'use strict';

const { ApiError } = require('../utils/api-error');

function sendError(res, status, code, message) {
  return res.status(status).json({
    success: false,
    error: { code, message },
    requestId: res.locals.requestId,
  });
}

function notFound(req, res) {
  return sendError(res, 404, 'NOT_FOUND', 'Route not found.');
}

function handleError(error, req, res, next) {
  if (res.headersSent) {
    res.destroy();
    return;
  }

  if (error instanceof ApiError) {
    return sendError(res, error.status, error.code, error.message);
  }
  if (['MongoNetworkError', 'MongoNetworkTimeoutError', 'MongoServerSelectionError',
    'MongoNotConnectedError', 'MongoOperationTimeoutError'].includes(error?.name)) {
    return sendError(res, 503, 'SERVICE_UNAVAILABLE', 'Service temporarily unavailable.');
  }

  switch (error?.type) {
    case 'entity.parse.failed':
    case 'request.size.invalid':
    case 'request.aborted':
      return sendError(res, 400, 'INVALID_REQUEST', 'Invalid request body.');
    case 'entity.too.large':
      return sendError(res, 413, 'BODY_TOO_LARGE', 'Request body is too large.');
    case 'charset.unsupported':
    case 'encoding.unsupported':
      return sendError(res, 415, 'UNSUPPORTED_ENCODING', 'Unsupported request encoding.');
    default:
      console.error(JSON.stringify({ event: 'request_error', requestId: res.locals.requestId }));
      return sendError(res, 500, 'INTERNAL_ERROR', 'Internal server error.');
  }
}

module.exports = { sendError, notFound, handleError };
