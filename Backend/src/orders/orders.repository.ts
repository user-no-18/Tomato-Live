import { z } from 'zod';
import { createSupabaseHeaders, getSupabaseConfig } from '../config/supabase.js';
import { ORDER_STATUSES } from './orderTransitions.js';
import {
  PAYMENT_STATUSES,
  type CreateOrderRecordResult,
  type OrderDetails,
  type OrderRepositoryResult,
  type OrdersRepository,
  type TransitionOrderRecordResult,
} from './orders.service.js';
import type { CreateOrderRequest, TransitionOrderRequest } from './orders.schemas.js';

const orderSummarySchema = z.object({
  id: z.string().uuid(),
  status: z.enum(ORDER_STATUSES),
  total: z.number().finite().nonnegative(),
});

const createOrderResultSchema = z.union([
  z.object({
    replayed: z.boolean(),
    order: orderSummarySchema,
  }),
  z.object({
    error: z.enum(['IDEMPOTENCY_CONFLICT', 'INVALID_ITEMS', 'INVALID_ORDER']),
  }),
]);

const orderDetailsSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(ORDER_STATUSES),
  payment_status: z.enum(PAYMENT_STATUSES),
  total: z.number().finite().nonnegative(),
  restaurant_id: z.string().uuid(),
  delivery_address: z.string(),
  delivery_lat: z.number().nullable(),
  delivery_lng: z.number().nullable(),
  created_at: z.string(),
  items: z.array(
    z.object({
      id: z.string().uuid(),
      menu_item_id: z.string().uuid().nullable(),
      item_name: z.string(),
      quantity: z.number().int().positive(),
      unit_price: z.number().finite().nonnegative(),
      line_total: z.number().finite().nonnegative(),
    }),
  ),
});

const transitionOrderResultSchema = z.union([
  z.object({
    order: orderSummarySchema.extend({
      payment_status: z.enum(PAYMENT_STATUSES),
    }),
  }),
  z.object({
    error: z.enum(['INVALID_ORDER_TRANSITION', 'FORBIDDEN', 'PAYMENT_REQUIRED', 'ORDER_NOT_FOUND']),
  }),
]);

type FetchOrder = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type OrdersRepositoryFactory = (accessToken: string) => OrdersRepository;

const dynamicFetch: FetchOrder = (input, init) => globalThis.fetch(input, init);

function failure<T>(
  error: Extract<OrderRepositoryResult<T>, { ok: false }>['error'],
): OrderRepositoryResult<T> {
  return { ok: false, error };
}

function responseFailure<T>(status: number): OrderRepositoryResult<T> {
  if (status === 401) {
    return failure('UNAUTHENTICATED');
  }
  if (status === 403) {
    return failure('FORBIDDEN');
  }
  return failure('ORDER_STORE_UNAVAILABLE');
}

async function request(
  fetchOrder: FetchOrder,
  url: URL,
  init: RequestInit,
): Promise<OrderRepositoryResult<Response>> {
  try {
    return { ok: true, value: await fetchOrder(url, init) };
  } catch (error) {
    if (error instanceof TypeError) {
      return failure('ORDER_STORE_UNAVAILABLE');
    }
    throw error;
  }
}

async function readJson(response: Response): Promise<OrderRepositoryResult<unknown>> {
  try {
    return { ok: true, value: await response.json() };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return failure('ORDER_STORE_INVALID_RESPONSE');
    }
    throw error;
  }
}

export function createOrdersRepository(
  fetchOrder: FetchOrder = dynamicFetch,
): OrdersRepositoryFactory {
  return (accessToken) => ({
    async createOrder(
      idempotencyKey: string,
      input: CreateOrderRequest,
    ): Promise<OrderRepositoryResult<CreateOrderRecordResult>> {
      const { supabaseProjectUrl, publishKey } = getSupabaseConfig();
      const headers = createSupabaseHeaders(accessToken, publishKey);
      headers.set('Content-Type', 'application/json');

      const response = await request(
        fetchOrder,
        new URL('/rest/v1/rpc/create_order', supabaseProjectUrl),
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            p_restaurant_id: input.restaurant_id,
            p_items: input.items,
            p_delivery_address: input.delivery_address,
            p_delivery_lat: input.delivery_lat ?? null,
            p_delivery_lng: input.delivery_lng ?? null,
            p_idempotency_key: idempotencyKey,
          }),
        },
      );
      if (!response.ok) {
        return response;
      }
      if (!response.value.ok) {
        return responseFailure(response.value.status);
      }

      const body = await readJson(response.value);
      if (!body.ok) {
        return body;
      }

      const parsed = createOrderResultSchema.safeParse(body.value);
      if (!parsed.success) {
        return failure('ORDER_STORE_INVALID_RESPONSE');
      }

      return { ok: true, value: parsed.data };
    },

    async getOrder(orderId: string): Promise<OrderRepositoryResult<OrderDetails | undefined>> {
      const { supabaseProjectUrl, publishKey } = getSupabaseConfig();
      const headers = createSupabaseHeaders(accessToken, publishKey);
      const orderUrl = new URL('/rest/v1/orders', supabaseProjectUrl);
      orderUrl.searchParams.set('id', `eq.${orderId}`);
      orderUrl.searchParams.set(
        'select',
        'id,status,payment_status,total,restaurant_id,delivery_address,delivery_lat,delivery_lng,created_at,items:order_items(id,menu_item_id,item_name,quantity,unit_price,line_total)',
      );

      const response = await request(fetchOrder, orderUrl, { headers });
      if (!response.ok) {
        return response;
      }
      if (!response.value.ok) {
        return responseFailure(response.value.status);
      }

      const body = await readJson(response.value);
      if (!body.ok) {
        return body;
      }

      const parsed = z.array(orderDetailsSchema).safeParse(body.value);
      if (!parsed.success || parsed.data.length > 1) {
        return failure('ORDER_STORE_INVALID_RESPONSE');
      }

      return { ok: true, value: parsed.data[0] };
    },

    async transitionOrderStatus(
      orderId: string,
      toStatus: TransitionOrderRequest['status'],
    ): Promise<OrderRepositoryResult<TransitionOrderRecordResult>> {
      const { supabaseProjectUrl, publishKey } = getSupabaseConfig();
      const headers = createSupabaseHeaders(accessToken, publishKey);
      headers.set('Content-Type', 'application/json');

      const response = await request(
        fetchOrder,
        new URL('/rest/v1/rpc/transition_order_status', supabaseProjectUrl),
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            p_order_id: orderId,
            p_to_status: toStatus,
          }),
        },
      );
      if (!response.ok) {
        return response;
      }
      if (!response.value.ok) {
        return responseFailure(response.value.status);
      }

      const body = await readJson(response.value);
      if (!body.ok) {
        return body;
      }

      const parsed = transitionOrderResultSchema.safeParse(body.value);
      if (!parsed.success) {
        return failure('ORDER_STORE_INVALID_RESPONSE');
      }

      return { ok: true, value: parsed.data };
    },
  });
}
