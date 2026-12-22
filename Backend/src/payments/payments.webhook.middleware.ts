import type { RequestHandler } from 'express';
import { ApiError } from '../errors/ApiError.js';
import { paymentWebhookEventSchema } from './payments.schemas.js';
import { verifyPaymentWebhookSignature } from './payments.signature.js';

export const verifyPaymentSignature: RequestHandler = (req, res, next): void => {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) {
    next(
      new ApiError(
        500,
        'PAYMENT_CONFIGURATION_ERROR',
        'Payment webhook verification is not configured',
      ),
    );
    return;
  }

  if (!Buffer.isBuffer(req.body)) {
    next(new ApiError(400, 'INVALID_WEBHOOK_BODY', 'Expected a raw JSON request body'));
    return;
  }

  const valid = verifyPaymentWebhookSignature(
    req.body,
    req.get('X-Signature'),
    secret,
    Math.floor(Date.now() / 1000),
  );

  if (!valid) {
    next(
      new ApiError(
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        'Webhook signature is invalid or expired',
      ),
    );
    return;
  }

  next();
};

export const parsePaymentWebhookEvent: RequestHandler = (req, res, next): void => {
  if (!Buffer.isBuffer(req.body)) {
    next(new ApiError(400, 'INVALID_WEBHOOK_BODY', 'Expected a raw JSON request body'));
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(req.body.toString('utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      next(new ApiError(400, 'INVALID_JSON', 'Request body contains invalid JSON'));
      return;
    }
    next(error);
    return;
  }

  const parsedEvent = paymentWebhookEventSchema.safeParse(payload);
  if (!parsedEvent.success) {
    next(
      new ApiError(
        400,
        'INVALID_PAYMENT_EVENT',
        'Payment webhook event is invalid',
        parsedEvent.error.issues.map((issue) => ({
          path: ['body', ...issue.path].map(String).join('.'),
          message: issue.message,
          code: issue.code,
        })),
      ),
    );
    return;
  }

  req.paymentWebhookEvent = parsedEvent.data;
  next();
};
