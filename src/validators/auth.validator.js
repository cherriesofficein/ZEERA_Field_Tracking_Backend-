'use strict';

const { z } = require('zod');
const { ApiError } = require('../utils/api-error');

const mobile = z.string().trim()
  .regex(/^(?:\+?91)?[6-9]\d{9}$/)
  .transform(value => '+91' + value.slice(-10));
const challengeId = z.uuidv4();

const schemas = {
  register: z.strictObject({
    employeeId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).toUpperCase(),
    fullName: z.string().trim().min(1).max(120)
      .regex(/^[\p{L}\p{M} .'’\-]+$/u).regex(/\p{L}/u)
      .transform(name => name.normalize('NFC').replace(/ +/g, ' ')),
    mobile,
  }),
  login: z.strictObject({ mobile }),
  resend: z.strictObject({ challengeId }),
  verify: z.strictObject({ challengeId, otp: z.string().regex(/^\d{4,8}$/) }),
  refresh: z.strictObject({ refreshToken: z.string().min(1).max(2048) }),
};

function validate(action) {
  return (req, res, next) => {
    if (!req.is('application/json')) {
      throw new ApiError(415, 'JSON_REQUIRED', 'Use application/json.');
    }
    const parsed = schemas[action].safeParse(req.body);
    if (!parsed.success) {
      const fields = new Set(parsed.error.issues.map(issue => issue.path[0] || 'body'));
      throw new ApiError(400, 'INVALID_INPUT', 'Invalid fields: ' + [...fields].join(', '));
    }
    req.body = parsed.data;
    if (['register', 'login', 'resend'].includes(action) && req.get('Idempotency-Key')) {
      const key = z.uuidv4().safeParse(req.get('Idempotency-Key'));
      if (!key.success) throw new ApiError(400, 'INVALID_KEY', 'Invalid Idempotency-Key.');
      req.idempotencyKey = key.data;
    }
    next();
  };
}

module.exports = { validate };
