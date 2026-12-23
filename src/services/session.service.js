'use strict';

const { randomUUID } = require('node:crypto');
const Session = require('../models/session.model');
const Employee = require('../models/employee.model');
const Registration = require('../models/registration.model');
const { digest, issueTokens, verifyToken, sessionLifetime } = require('../utils/tokens');
const { unauthorized } = require('../utils/api-error');

async function createSession(config, employee) {
  const sid = randomUUID();
  const expiresAt = new Date(Date.now() + sessionLifetime * 1000);
  const tokens = issueTokens(config, employee._id, sid, expiresAt);
  await Session.create({
    _id: sid, employee: employee._id, expiresAt,
    refreshDigest: digest(tokens.refreshToken),
  });
  return tokens;
}

function activeSession({ sid, sub }) {
  return { _id: sid, employee: sub, revokedAt: null, expiresAt: { $gt: new Date() } };
}

async function getIdentity(config, token) {
  const claims = verifyToken(config, token, 'access');
  const session = await Session.findOne({
    ...activeSession(claims),
    biometricVerifiedAt: { $type: 'date' },
  }).lean();
  if (!session || !Number.isInteger(session.cardVersion) || session.cardVersion < 1) {
    throw unauthorized();
  }
  const employee = await Employee.findOne({
    _id: claims.sub,
    status: 'ACTIVE',
    role: 'EXECUTIVE',
    card_revoked_at: null,
    card_version: session.cardVersion,
  }).lean();
  if (!employee?.registration || !await Registration.exists({
    _id: employee.registration, status: 'approved', executive_id: employee.employeeId,
  })) throw unauthorized();
  return { employee, sessionId: claims.sid, verifiedAt: session.biometricVerifiedAt };
}
async function revokeSession(sessionId, employeeId) {
  await Session.updateOne(
    { _id: sessionId, employee: employeeId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

async function refreshSession(config, refreshToken) {
  const claims = verifyToken(config, refreshToken, 'refresh');
  const employee = await Employee.findById(claims.sub).lean();
  if (!employee || !Employee.canSignIn(employee)) throw unauthorized();

  const tokens = issueTokens(config, claims.sub, claims.sid, new Date(claims.exp * 1000));
  // Compare and replace in one write. A valid but already rotated token revokes this session.
  const result = await Session.updateOne(
    { ...activeSession(claims), refreshDigest: digest(refreshToken) },
    { $set: { refreshDigest: digest(tokens.refreshToken) } },
  );
  if (!result.matchedCount) {
    await revokeSession(claims.sid, claims.sub);
    throw unauthorized();
  }
  return tokens;
}

module.exports = { createSession, getIdentity, refreshSession, revokeSession };

