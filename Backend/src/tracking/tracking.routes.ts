import { Router, type Response } from 'express';
import { ApiError } from '../errors/ApiError.js';
import { userMiddleware } from '../middleware/userMiddleware.js';
import validateRequest from '../middleware/validateRequest.js';
import { orderIdParamsSchema } from '../orders/orders.schemas.js';
import type { OrdersServiceFactory } from '../orders/orders.controller.js';
import type { TrackingBroadcaster, TrackingEvent } from './tracking.contracts.js';

const HEARTBEAT_INTERVAL_MS = 15_000;

function writeSseEvent(res: Response, event: TrackingEvent): void {
  res.write(`event: ${event.type}\n`);
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

export function createTrackingRouter(
  createOrdersService: OrdersServiceFactory,
  broadcaster: TrackingBroadcaster,
): Router {
  const router = Router();

  router.get(
    '/:id/track',
    userMiddleware,
    validateRequest({ params: orderIdParamsSchema }),
    async (req, res, next): Promise<void> => {
      const accessToken = req.supabaseAccessToken;
      const orderId = typeof req.params.id === 'string' ? req.params.id : undefined;

      if (!accessToken || !orderId) {
        next(new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required'));
        return;
      }

      // Reuse the same participant/RLS visibility check as GET /api/orders/:id.
      const orderResult = await createOrdersService(accessToken).getOrder(orderId);
      if (!orderResult.ok) {
        if (orderResult.error === 'ORDER_NOT_FOUND') {
          next(new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found'));
          return;
        }
        next(new ApiError(503, 'ORDER_STORE_UNAVAILABLE', 'Unable to access order data'));
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      writeSseEvent(res, {
        type: 'status',
        order_id: orderId,
        status: orderResult.order.status,
        timestamp: new Date().toISOString(),
      });

      const unsubscribe = broadcaster.subscribe(orderId, (event) => {
        if (!res.writableEnded) {
          writeSseEvent(res, event);
        }
      });

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': heartbeat\n\n');
        }
      }, HEARTBEAT_INTERVAL_MS);

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    },
  );

  return router;
}
