'use strict';
const { timingSafeEqual, createHash } = require('node:crypto');
const { ApiError } = require('../utils/api-error');
const digest = value => createHash('sha256').update(value).digest();
function requireAdmin(req, res, next) {
  const secret = req.app.locals.auth.ADMIN_API_KEY;
  if (!secret) return next(new ApiError(503, 'ADMIN_UNAVAILABLE', 'Admin integration is not configured.'));
  const token = /^Bearer\s+([^\s]+)$/i.exec(req.get('authorization') || '')?.[1];
  if (!token || !timingSafeEqual(digest(token), digest(secret))) {
    return next(new ApiError(401, 'UNAUTHORIZED', 'Admin authentication required.'));
  }
  next();
}
module.exports = { requireAdmin };
