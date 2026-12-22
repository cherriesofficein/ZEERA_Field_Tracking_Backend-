const { randomBytes } = require('node:crypto');
const Challenge = require('../models/otp-challenge.model');
const { sendChallenge, consumeChallenge } = require('./otp.service');
const { ApiError } = require('../utils/api-error');
const { digest } = require('../utils/tokens');

async function send(config, mobile) {
  if (!config.TWOFACTOR_API_KEY) throw new ApiError(503,'OTP_UNAVAILABLE','SMS verification is temporarily unavailable.');
  return sendChallenge(config, { mobile, purpose: 'REGISTER' });
}
async function verify(config, challengeId, otp) {
  const challenge = await consumeChallenge(config, challengeId, otp);
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 15 * 60000);
  const result = await Challenge.updateOne(
    { challengeId, purpose:'REGISTER', state:'CONSUMED' },
    { $set:{ registrationDigest:digest(token), registrationExpiresAt:expiresAt } }
  );
  if (!result.matchedCount || challenge.purpose !== 'REGISTER') throw new ApiError(401,'INVALID_CHALLENGE','Invalid challenge.');
  return { registration_token:token, expiresAt };
}
async function requireVerifiedMobile(mobile, token, key) {
  const result = await Challenge.findOneAndUpdate(
    { mobile, purpose:'REGISTER', state:'CONSUMED', registrationDigest:digest(token),
      registrationExpiresAt:{$gt:new Date()}, $or:[{ registrationKey:{$exists:false} },{ registrationKey:digest(key) }] },
    { $set:{registrationKey:digest(key)} }, {returnDocument:'after'}
  );
  if (!result) {
    const challenge = await Challenge.findOne({ mobile, purpose:'REGISTER', state:'CONSUMED', registrationDigest:digest(token) }).select('registrationExpiresAt +registrationKey').lean();
    if (challenge?.registrationExpiresAt <= new Date()) throw new ApiError(401,'REGISTRATION_TOKEN_EXPIRED','Mobile verification expired. Request a new OTP.');
    if (challenge?.registrationKey && challenge.registrationKey !== digest(key)) throw new ApiError(409,'REGISTRATION_KEY_CHANGED','Reuse the original Idempotency-Key for this registration.');
    throw new ApiError(401,'INVALID_REGISTRATION_TOKEN','Use the registration_token issued for this mobile number.');
  }
}
module.exports = {send,verify,requireVerifiedMobile};

