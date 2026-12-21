import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { ApiError } from '../errors/ApiError.js';

const REQUEST_PARTS = ['body', 'params', 'query'] as const;
type RequestPart = (typeof REQUEST_PARTS)[number];
type RequestSchemas = Partial<Record<RequestPart, z.ZodType>>;

interface ValidationDetail {
  path: string;
  message: string;
  code: string;
}

function isRequestPart(part: string): part is RequestPart {
  return REQUEST_PARTS.some((requestPart) => requestPart === part);
}

function isZodSchema(value: unknown): value is z.ZodType {
  return (
    typeof value === 'object' &&
    value !== null &&
    'safeParseAsync' in value &&
    typeof value.safeParseAsync === 'function'
  );
}

function toIssueDetails(part: RequestPart, issues: z.ZodIssue[]): ValidationDetail[] {
  return issues.map((issue) => ({
    path: [part, ...issue.path].map(String).join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

function replaceRequestPart(req: Request, part: RequestPart, value: unknown): void {
  // Express 5 exposes req.query as a getter, so define a parsed own value for handlers.
  Object.defineProperty(req, part, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  });
}

function validateRequest(schemas: RequestSchemas): RequestHandler {
  if (!schemas || typeof schemas !== 'object' || Array.isArray(schemas)) {
    throw new TypeError('Request validation schemas must be an object');
  }

  const schemaEntries: Array<{ part: RequestPart; schema: z.ZodType }> = [];

  for (const [part, schema] of Object.entries(schemas)) {
    if (!isRequestPart(part)) {
      throw new TypeError(`Unsupported request part: ${part}`);
    }

    if (!isZodSchema(schema)) {
      throw new TypeError(`A Zod schema is required for req.${part}`);
    }

    schemaEntries.push({ part, schema });
  }

  return async (req, res, next): Promise<void> => {
    try {
      const results = await Promise.all(
        schemaEntries.map(async ({ part, schema }) => ({
          part,
          result: await schema.safeParseAsync(req[part]),
        })),
      );

      const details = results.flatMap(({ part, result }) =>
        result.success ? [] : toIssueDetails(part, result.error.issues),
      );

      if (details.length > 0) {
        next(new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', details));
        return;
      }

      for (const { part, result } of results) {
        if (result.success) {
          replaceRequestPart(req, part, result.data);
        }
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}

export default validateRequest;
