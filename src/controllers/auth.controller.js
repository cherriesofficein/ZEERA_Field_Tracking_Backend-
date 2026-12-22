'use strict';

const auth = require('../services/auth.service');
const { requestChallenge, resendChallenge } = require('../services/otp.service');
const { refreshSession, revokeSession } = require('../services/session.service');

function success(res, data, status = 200) {
  return res.status(status).json({ success: true, data, requestId: res.locals.requestId });
}

function startChallenge(action) {
  return async (req, res) => {
    const data = await requestChallenge(req.app.locals.auth, action, req.body, req.idempotencyKey);
    return success(res, data, 202);
  };
}

async function verifyOtp(req, res) {
  return success(res, await auth.verify(req.app.locals.auth, req.body));
}

async function refresh(req, res) {
  return success(res, await refreshSession(req.app.locals.auth, req.body.refreshToken));
}

async function logout(req, res) {
  await revokeSession(req.auth.sessionId, req.auth.employee._id);
  return success(res, { loggedOut: true });
}

function me(req, res) {
  return success(res, auth.profile(req.auth.employee));
}

module.exports = {
  register: startChallenge(auth.register),
  login: startChallenge(auth.login),
  sendOtp: startChallenge(resendChallenge),
  verifyOtp, refresh, logout, me,
};
