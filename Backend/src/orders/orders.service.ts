import type { CreateOrderRequest } from './orders.schemas.js';
import type { OrderStatus } from './orderTransitions.js';

export interface OrderSummary {
  id: string;
  status: OrderStatus;
  total: number;
}

export interface OrderDetails extends OrderSummary {
  restaurant_id: string;
  delivery_address: string;
  delivery_lat: number | null;
  delivery_lng: number | null;
  created_at: string;
  items: Array<{
    id: string;
    menu_item_id: string | null;
    item_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
}

export type OrderRepositoryError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'ORDER_STORE_UNAVAILABLE'
  | 'ORDER_STORE_INVALID_RESPONSE';

export type OrderRepositoryResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: OrderRepositoryError };

export type CreateOrderRecordResult =
  | { replayed: boolean; order: OrderSummary }
  | { error: 'IDEMPOTENCY_CONFLICT' | 'INVALID_ITEMS' | 'INVALID_ORDER' };

export interface OrdersRepository {
  createOrder(
    idempotencyKey: string,
    input: CreateOrderRequest,
  ): Promise<OrderRepositoryResult<CreateOrderRecordResult>>;
  getOrder(orderId: string): Promise<OrderRepositoryResult<OrderDetails | undefined>>;
}

export type OrderServiceError =
  | OrderRepositoryError
  | 'IDEMPOTENCY_CONFLICT'
  | 'INVALID_ORDER'
  | 'ORDER_NOT_FOUND';

export type CreateOrderResult =
  | { ok: true; order: OrderSummary; replayed: boolean }
  | { ok: false; error: OrderServiceError };

export type GetOrderResult =
  | { ok: true; order: OrderDetails }
  | { ok: false; error: OrderServiceError };

export interface OrdersService {
  createOrder(
    idempotencyKey: string,
    input: CreateOrderRequest,
  ): Promise<CreateOrderResult>;
  getOrder(orderId: string): Promise<GetOrderResult>;
}

export function createOrdersService(repository: OrdersRepository): OrdersService {
  return {
    async createOrder(idempotencyKey, input) {
      const result = await repository.createOrder(idempotencyKey, input);
      if (!result.ok) {
        return result;
      }

      if ('error' in result.value) {
        if (result.value.error === 'IDEMPOTENCY_CONFLICT') {
          return { ok: false, error: 'IDEMPOTENCY_CONFLICT' };
        }
        return { ok: false, error: 'INVALID_ORDER' };
      }

      return {
        ok: true,
        order: result.value.order,
        replayed: result.value.replayed,
      };
    },

    async getOrder(orderId) {
      const result = await repository.getOrder(orderId);
      if (!result.ok) {
        return result;
      }

      if (!result.value) {
        return { ok: false, error: 'ORDER_NOT_FOUND' };
      }

      return { ok: true, order: result.value };
    },
  };
}
