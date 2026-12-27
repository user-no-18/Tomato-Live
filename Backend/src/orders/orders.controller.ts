import type { RequestHandler } from 'express';
import { ApiError } from '../errors/ApiError.js';
import type { TrackingBroadcaster } from '../tracking/tracking.contracts.js';
import type { CreateOrderRequest, TransitionOrderRequest } from './orders.schemas.js';
import type { OrderServiceError, OrdersService } from './orders.service.js';

export interface OrdersController {
  create: RequestHandler;
  get: RequestHandler;
  transitionStatus: RequestHandler;
}

export type OrdersServiceFactory = (accessToken: string) => OrdersService;
export type OrderReadyHook = (orderId: string, accessToken: string) => void;

function toApiError(error: OrderServiceError): ApiError {
  switch (error) {
    case 'UNAUTHENTICATED':
      return new ApiError(401, error, 'A valid bearer token is required');
    case 'FORBIDDEN':
      return new ApiError(403, error, 'You cannot access this order');
    case 'IDEMPOTENCY_CONFLICT':
      return new ApiError(
        409,
        error,
        'Idempotency-Key was already used with a different order request',
      );
    case 'INVALID_ORDER':
      return new ApiError(400, error, 'Restaurant or menu items are unavailable');
    case 'ORDER_NOT_FOUND':
      return new ApiError(404, error, 'Order not found');
    case 'INVALID_ORDER_TRANSITION':
      return new ApiError(409, error, 'Order cannot transition to the requested status');
    case 'PAYMENT_REQUIRED':
      return new ApiError(409, error, 'Order cannot be accepted until payment succeeds');
    case 'ORDER_STORE_INVALID_RESPONSE':
      return new ApiError(502, error, 'Order service returned invalid data');
    case 'ORDER_STORE_UNAVAILABLE':
      return new ApiError(503, error, 'Unable to access order data');
  }
}

export function createOrdersController(
  createService: OrdersServiceFactory,
  onOrderReady?: OrderReadyHook,
  broadcaster?: TrackingBroadcaster,
): OrdersController {
  const create: RequestHandler = async (req, res, next): Promise<void> => {
    const accessToken = req.supabaseAccessToken;
    const idempotencyKey = req.idempotencyKey;
    if (!accessToken || !idempotencyKey) {
      next(new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required'));
      return;
    }

    const input: CreateOrderRequest = req.body;
    const result = await createService(accessToken).createOrder(idempotencyKey, input);
    if (!result.ok) {
      next(toApiError(result.error));
      return;
    }

    res.status(result.replayed ? 200 : 201).json(result.order);
  };

  const get: RequestHandler = async (req, res, next): Promise<void> => {
    const accessToken = req.supabaseAccessToken;
    const orderId = typeof req.params.id === 'string' ? req.params.id : undefined;
    if (!accessToken) {
      next(new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required'));
      return;
    }
    if (!orderId) {
      next(new ApiError(400, 'VALIDATION_ERROR', 'Order ID must be a UUID'));
      return;
    }

    const result = await createService(accessToken).getOrder(orderId);
    if (!result.ok) {
      next(toApiError(result.error));
      return;
    }

    if (broadcaster) {
      void broadcaster.publish({
        type: 'status',
        order_id: orderId,
        status: result.order.status,
        timestamp: new Date().toISOString(),
      });
    }

    if (result.order.status === 'READY' && onOrderReady) {
      // Fire-and-forget enqueue so dispatch never runs inside the HTTP request.
      onOrderReady(orderId, accessToken);
    }

    res.json(result.order);
  };

  const transitionStatus: RequestHandler = async (req, res, next): Promise<void> => {
    const accessToken = req.supabaseAccessToken;
    const orderId = typeof req.params.id === 'string' ? req.params.id : undefined;
    if (!accessToken) {
      next(new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required'));
      return;
    }
    if (!orderId) {
      next(new ApiError(400, 'VALIDATION_ERROR', 'Order ID must be a UUID'));
      return;
    }

    const input: TransitionOrderRequest = req.body;
    const result = await createService(accessToken).transitionOrderStatus(orderId, input.status);
    if (!result.ok) {
      next(toApiError(result.error));
      return;
    }

    if (broadcaster) {
      void broadcaster.publish({
        type: 'status',
        order_id: orderId,
        status: result.order.status,
        timestamp: new Date().toISOString(),
      });
    }

    if (result.order.status === 'READY' && onOrderReady) {
      // Fire-and-forget enqueue so dispatch never runs inside the HTTP request.
      onOrderReady(orderId, accessToken);
    }

    res.json(result.order);
  };

  return { create, get, transitionStatus };
}
