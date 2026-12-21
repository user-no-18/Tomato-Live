const ApiError = require('../errors/ApiError');

const REQUEST_PARTS = ['body', 'params', 'query'];

function toIssueDetails(part, issues) {
  return issues.map((issue) => ({
    path: [part, ...issue.path].map(String).join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

function replaceRequestPart(req, part, value) {
  if (part === 'query') {
    // Express 5 exposes req.query as a getter, so define a parsed own value for handlers.
    Object.defineProperty(req, part, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
    return;
  }

  req[part] = value;
}

function validateRequest(schemas) {
  if (!schemas || typeof schemas !== 'object' || Array.isArray(schemas)) {
    throw new TypeError('Request validation schemas must be an object');
  }

  for (const [part, schema] of Object.entries(schemas)) {
    if (!REQUEST_PARTS.includes(part)) {
      throw new TypeError(`Unsupported request part: ${part}`);
    }

    if (!schema || typeof schema.safeParseAsync !== 'function') {
      throw new TypeError(`A Zod schema is required for req.${part}`);
    }
  }

  return async function requestValidationMiddleware(req, res, next) {
    try {
      const results = await Promise.all(
        Object.entries(schemas).map(async ([part, schema]) => ({
          part,
          result: await schema.safeParseAsync(req[part]),
        })),
      );

      const details = results.flatMap(({ part, result }) =>
        result.success ? [] : toIssueDetails(part, result.error.issues),
      );

      if (details.length > 0) {
        return next(new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', details));
      }

      for (const { part, result } of results) {
        replaceRequestPart(req, part, result.data);
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = validateRequest;
