'use strict';

const { randomUUID } = require('node:crypto');
const Challenge = require('../models/otp-challenge.model');
const { sendSms, verifySms } = require('./twofactor.service');
const { ApiError } = require('../utils/api-error');
const { digest } = require('../utils/tokens');

const lifetime = 300;
const cooldown = 60;
const hour = 3600_000;
const maxSends = 10;
const maxAttempts = 20;

function invalid() {
  return new ApiError(401, 'INVALID_CHALLENGE', 'Invalid or expired challenge or OTP.');
}

function limited() {
  return new ApiError(429, 'OTP_LIMIT', 'Too many OTP requests. Please try again later.');
}

function challengeResponse({ challengeId, expiresAt, sends }) {
  const elapsed = Math.floor((Date.now() - sends.at(-1).getTime()) / 1000);
  return { challengeId, expiresAt, resendAfterSeconds: Math.max(0, cooldown - elapsed) };
}

async function sendChallenge(config, input, requestDigest, previousId) {
  const { mobile, purpose, employee, employeeId, fullName } = input;
  const now = new Date();
  const current = await Challenge.findOne({ mobile }).lean();
  if (previousId && (current?.challengeId !== previousId || current.state !== 'SENT' ||
      current.expiresAt <= now)) throw invalid();

  const sends = (current?.sends || []).filter(date => now - date < hour);
  if (sends.length >= maxSends || (sends.length && now - sends.at(-1) < cooldown * 1000)) {
    throw limited();
  }

  const challengeId = randomUUID();
  const expiresAt = new Date(now.getTime() + lifetime * 1000);
  const record = {
    challengeId, requestDigest, purpose, mobile, employee, employeeId, fullName,
    attempts: 0, sends: [...sends, now], state: 'SENDING',
    expiresAt, purgeAt: new Date(now.getTime() + hour),
  };
  // Reserve before the network call. Only one concurrent sender can replace the same version.
  try {
    if (current) {
      const claim = await Challenge.replaceOne(
        { _id: current._id, challengeId: current.challengeId, state: current.state },
        { ...record, createdAt: current.createdAt }, { runValidators: true },
      );
      if (!claim.matchedCount) throw limited();
    } else {
      await Challenge.create(record);
    }
  } catch (error) {
    if (error.code === 11000) throw limited();
    throw error;
  }

  let providerSession;
  try {
    providerSession = await sendSms(config, mobile);
  } catch (error) {
    await Challenge.updateOne({ challengeId }, {
      $set: { state: 'FAILED' }, $unset: { employeeId: 1, fullName: 1 },
    });
    throw error;
  }
  const result = await Challenge.updateOne(
    { challengeId, state: 'SENDING', expiresAt: { $gt: new Date() } },
    { $set: { state: 'SENT', providerSession } },
  );
  if (!result.matchedCount) throw invalid();
  return challengeResponse(record);
}

async function resendChallenge(config, { challengeId }, requestDigest) {
  const previous = await Challenge.findOne({ challengeId, state: 'SENT' }).lean();
  if (!previous) throw invalid();
  if (previous.purpose === 'REGISTER' && !config.ALLOW_EMPLOYEE_REGISTRATION) throw invalid();
  return sendChallenge(config, previous, requestDigest, challengeId);
}

async function requestChallenge(config, action, body, key) {
  // Bind retries to the exact validated payload and operation. Never replay OTP verification.
  const requestDigest = key ? digest(JSON.stringify([action.name, body, key])) : undefined;
  if (requestDigest) {
    const prior = await Challenge.findOne({ requestDigest }).lean();
    if (prior?.state === 'SENT' && prior.expiresAt > new Date()) return challengeResponse(prior);
    if (prior) throw new ApiError(409, 'REQUEST_CONFLICT', 'Request is pending or no longer active.');
  }
  return action(config, body, requestDigest);
}

async function consumeChallenge(config, challengeId, otp) {
  const active = () => ({ challengeId, purpose: 'REGISTER', state: 'SENT', expiresAt: { $gt: new Date() } });
  const attempt = await Challenge.findOneAndUpdate(
    { ...active(), attempts: { $lt: maxAttempts } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  ).select('+providerSession').lean();
  if (!attempt?.providerSession) {
    const challenge = await Challenge.findOne({challengeId, purpose:'REGISTER'}).select('state expiresAt attempts').lean();
    if (challenge?.state === 'SENT' && challenge.expiresAt <= new Date()) {
      throw new ApiError(401, 'OTP_EXPIRED', 'OTP expired. Request a new OTP.');
    }
    if (challenge?.state === 'SENT' && challenge.attempts >= maxAttempts) {
      throw new ApiError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Verification limit reached. Request a new OTP.');
    }
    throw invalid();
  }
  if (!await verifySms(config, attempt.providerSession, otp)) {
    throw new ApiError(401, 'OTP_REJECTED', 'OTP is incorrect or expired at the SMS provider.');
  }

  // Recheck validity after verification. Only the winner can open a session.
  const consumed = await Challenge.findOneAndUpdate(active(), {
    $set: { state: 'CONSUMED' },
    $unset: { providerSession: 1, employeeId: 1, fullName: 1 },
  }, { returnDocument: 'before' }).lean();
  if (!consumed) throw invalid();
  return consumed;
}

module.exports = { sendChallenge, resendChallenge, requestChallenge, consumeChallenge };

 

