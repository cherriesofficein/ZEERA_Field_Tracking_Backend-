'use strict';

const { randomBytes, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Session = require('../models/session.model');
const face = require('./face-verification.service');
const Employee = require('../models/employee.model');
const Registration = require('../models/registration.model');
const LoginChallenge = require('../models/login-challenge.model');
const { digest, issueTokens, sessionLifetime } = require('../utils/tokens');
const { ApiError } = require('../utils/api-error');
const { matchesCardDetails } = require('../utils/card-reference');

async function verifyCard({ reference: cardReference, details }, config) {
  const employee = await Employee.findOne({
    card_reference: cardReference,
    status: 'ACTIVE',
    role: 'EXECUTIVE',
    card_revoked_at: null,
    card_version: { $gte: 1 },
    mobileVerifiedAt: { $type: 'date' },
  }).select('+selfie_asset').lean();
  if (!employee?.selfie_asset || !employee.registration ||
      (details && !matchesCardDetails(employee, details)) ||
      !await Registration.exists({
        _id: employee.registration, status: 'approved', executive_id: employee.employeeId,
      })) {
    throw new ApiError(401, 'INVALID_CARD', 'Card is invalid or unavailable.');
  }

  const verificationStatus = await face.readiness(config);
  const challengeId = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 5 * 60_000);
  const fields = {
    challengeDigest: digest(challengeId),
    cardVersion: employee.card_version,
    cardDigest: digest(cardReference),
    expiresAt,
    consumedAt: null,
    completedAt: null,
  };
  try {
    await LoginChallenge.updateOne({ employee: employee._id }, { $set: fields }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    await LoginChallenge.updateOne({ employee: employee._id }, { $set: fields });
  }
  return {
    challenge_id: challengeId,
    expires_at: expiresAt,
    verification_status: verificationStatus,
    liveness_session: verificationStatus === 'ready' ? { method: 'selfie_upload', challenge_id: challengeId } : null,
  };
}

async function currentEmployee(challenge, session) {
  const employee = await Employee.findOne({
    _id: challenge.employee, status: 'ACTIVE', role: 'EXECUTIVE',
    card_version: challenge.cardVersion, card_revoked_at: null,
    mobileVerifiedAt: { $type: 'date' },
  }).select('+card_reference +selfie_asset').session(session ?? null).lean();
  if (!employee?.card_reference || !employee.selfie_asset || !employee.registration ||
      digest(employee.card_reference) !== challenge.cardDigest ||
      !await Registration.exists({
        _id: employee.registration, status: 'approved', executive_id: employee.employeeId,
      }).session(session ?? null)) {
    throw new ApiError(401, 'INVALID_CARD', 'Card is invalid or unavailable.');
  }
  return employee;
}

async function completeLogin(config, challengeId, selfie, requestId) {
  if (!face.configured(config)) throw new ApiError(503, 'VERIFICATION_UNAVAILABLE', 'Face verification is temporarily unavailable.');
  const now = new Date();
  const challenge = await LoginChallenge.findOneAndUpdate(
    { challengeDigest: digest(challengeId), consumedAt: null, expiresAt: { $gt: now } },
    { $set: { consumedAt: now } }, { returnDocument: 'after' },
  ).select('+cardDigest').lean();
  if (!challenge) throw new ApiError(401, 'INVALID_CHALLENGE', 'Scan your card again.');
  const employee = await currentEmployee(challenge);
  const captureDigest = await face.verifyFace(config, employee.selfie_asset, selfie, requestId);
  try {
    return await mongoose.connection.transaction(async session => {
      const completion = await LoginChallenge.updateOne({
        _id: challenge._id, challengeDigest: digest(challengeId),
        consumedAt: now, completedAt: null, expiresAt: { $gt: new Date() },
      }, { $set: { completedAt: new Date() } }, { session });
      if (!completion.matchedCount) throw new ApiError(401, 'INVALID_CHALLENGE', 'Scan your card again.');
      const latest = await currentEmployee(challenge, session);
      if (latest.selfie_asset !== employee.selfie_asset) throw new ApiError(401, 'INVALID_CHALLENGE', 'Scan your card again.');
      const sid = randomUUID();
      const verifiedAt = new Date();
      const expiresAt = new Date(verifiedAt.getTime() + sessionLifetime * 1000);
      const tokens = issueTokens(config, latest._id, sid, expiresAt);
      await Session.create([{
        _id: sid, employee: latest._id, expiresAt, cardVersion: challenge.cardVersion,
        refreshDigest: digest(tokens.refreshToken), biometricVerifiedAt: verifiedAt, captureDigest,
      }], { session });
      await Employee.updateOne({ _id: latest._id }, { $set: { last_login_at: verifiedAt } }, { session });
      return { tokenType: tokens.tokenType, accessToken: tokens.accessToken, expiresIn: tokens.expiresIn };
    });
  } catch (error) {
    if (error.code === 11000) throw new ApiError(401, 'FACE_VERIFICATION_FAILED', 'Capture a new selfie.');
    throw error;
  }
}

module.exports = { verifyCard, completeLogin };




