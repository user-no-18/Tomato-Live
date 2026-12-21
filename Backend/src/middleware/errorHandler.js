const ApiError = require('../errors/ApiError');

function normalizeError(error) {
  if (error instanceof ApiError) {
    return error;
  }

  if (error && error.type === 'entity.parse.failed') {
    return new ApiError(400, 'INVALID_JSON', 'Request body contains invalid JSON');
  }

  return new ApiError(500, 'INTERNAL_SERVER_ERROR', 'Internal server error');
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const apiError = normalizeError(error);

  if (apiError.statusCode >= 500 && req.log && typeof req.log.error === 'function') {
    req.log.error({ err: error }, 'Unhandled API error');
  }

  return res.status(apiError.statusCode).json({
    error: {
      code: apiError.code,
      message: apiError.message,
      details: apiError.details,
    },
  });
}

module.exports = errorHandler;
