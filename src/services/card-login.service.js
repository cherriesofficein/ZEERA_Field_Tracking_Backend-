'use strict';

const { randomBytes } = require('node:crypto');
const Employee = require('../models/employee.model');
const Registration = require('../models/registration.model');
const LoginChallenge = require('../models/login-challenge.model');
const { digest } = require('../utils/tokens');
const { ApiError } = require('../utils/api-error');

async function verifyCard(cardReference) {
  const employee = await Employee.findOne({
    card_reference: cardReference,
    status: 'ACTIVE',
    role: 'EXECUTIVE',
    card_revoked_at: null,
    card_version: { $gte: 1 },
    mobileVerifiedAt: { $type: 'date' },
  }).select('+selfie_asset').lean();
  if (!employee?.selfie_asset || !employee.registration ||
      !await Registration.exists({
        _id: employee.registration, status: 'approved', executive_id: employee.employeeId,
      })) {
    throw new ApiError(401, 'INVALID_CARD', 'Card is invalid or unavailable.');
  }

  const challengeId = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 5 * 60_000);
  const fields = {
    challengeDigest: digest(challengeId),
    cardVersion: employee.card_version,
    cardDigest: digest(cardReference),
    expiresAt,
    consumedAt: null,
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
    liveness_session: null,
  };
}

module.exports = { verifyCard };
