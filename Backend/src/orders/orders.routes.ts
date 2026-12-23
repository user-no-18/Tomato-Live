import { Router, type RequestHandler } from 'express';
import { ApiError } from '../errors/ApiError.js';
import { requireRoles, userMiddleware } from '../middleware/userMiddleware.js';
import validateRequest from '../middleware/validateRequest.js';
import type { OrdersController } from './orders.controller.js';
import {
  createOrderBodySchema,
  idempotencyKeySchema,
  orderIdParamsSchema,
  transitionOrderBodySchema,
} from './orders.schemas.js';

const validateIdempotencyKey: RequestHandler = (req, res, next): void => {
  const result = idempotencyKeySchema.safeParse(req.get('Idempotency-Key'));
  if (!result.success) {
    next(
      new ApiError(
        400,
        'VALIDATION_ERROR',
        'Request validation failed',
        result.error.issues.map((issue) => ({
          path: 'headers.Idempotency-Key',
          message: issue.message,
          code: issue.code,
        })),
      ),
    );
    return;
  }

  req.idempotencyKey = result.data;
  next();
};

export function createOrdersRouter(controller: OrdersController): Router {
  const router = Router();

  router.post(
    '/',
    userMiddleware,
    requireRoles('customer'),
    validateRequest({ body: createOrderBodySchema }),
    validateIdempotencyKey,
    controller.create,
  );

  router.get(
    '/:id',
    userMiddleware,
    validateRequest({ params: orderIdParamsSchema }),
    controller.get,
  );

  router.post(
    '/:id/status',
    userMiddleware,
    validateRequest({ params: orderIdParamsSchema, body: transitionOrderBodySchema }),
    controller.transitionStatus,
  );

  return router;
}
