'use strict';

const { getIdentity } = require('../services/session.service');
const { ApiError, unauthorized } = require('../utils/api-error');

async function authenticate(req, res, next) {
  const match = /^Bearer ([\w.-]+)$/i.exec(req.get('authorization') || '');
  if (!match) throw unauthorized();
  req.auth = await getIdentity(req.app.locals.auth, match[1]);
  next();
}

function authorize(...roles) {
  return (req, res, next) => {
    if (!req.auth) throw unauthorized();
    if (!roles.includes(req.auth.employee.role)) {
      throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions.');
    }
    next();
  };
}

module.exports = { authenticate, authorize };
