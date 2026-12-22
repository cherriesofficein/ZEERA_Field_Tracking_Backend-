'use strict';

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function unauthorized() {
  return new ApiError(401, 'UNAUTHORIZED', 'Authentication failed or session expired.');
}

module.exports = { ApiError, unauthorized };
