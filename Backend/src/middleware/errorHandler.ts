import type { ErrorRequestHandler, Request } from 'express';
import { ApiError } from '../errors/ApiError.js';

type RequestLogger = {
  error: (object: { err: unknown }, message: string) => void;
};

type RequestWithLogger = Request & {
  log?: RequestLogger;
};

function isMalformedJson(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    error.type === 'entity.parse.failed'
  );
}

function isPayloadTooLarge(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    error.type === 'entity.too.large'
  );
}

function normalizeError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }

  if (isMalformedJson(error)) {
    return new ApiError(400, 'INVALID_JSON', 'Request body contains invalid JSON');
  }

  if (isPayloadTooLarge(error)) {
    return new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds the allowed size');
  }

  return new ApiError(500, 'INTERNAL_SERVER_ERROR', 'Internal server error');
}

const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  const apiError = normalizeError(error);
  const logger = (req as RequestWithLogger).log;

  if (apiError.statusCode >= 500) {
    logger?.error({ err: error }, 'Unhandled API error');
  }

  return res.status(apiError.statusCode).json({
    error: {
      code: apiError.code,
      message: apiError.message,
      details: apiError.details,
    },
  });
};

export default errorHandler;
