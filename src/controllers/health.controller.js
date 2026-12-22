'use strict';

const { pingDatabase } = require('../config/database');
const { sendError } = require('../middlewares/error.middleware');

async function getHealth(req, res) {
  if (!(await pingDatabase())) {
    return sendError(res, 503, 'SERVICE_UNAVAILABLE', 'Service temporarily unavailable.');
  }
  return res.json({
    success: true,
    data: { status: 'ok', database: 'up' },
    requestId: res.locals.requestId,
  });
}

module.exports = { getHealth };
