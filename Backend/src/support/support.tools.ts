import { getSupabaseProjectUrl, getSupabaseSecretKey } from '../config/supabase.js';
import type { OrderStatus } from '../orders/orderTransitions.js';
import type { OrderDetails, OrdersService, PaymentStatus } from '../orders/orders.service.js';
import type { Coordinates, RiderLocationStore } from '../riders/riders.contracts.js';
import { calculateEta } from '../tracking/tracking.eta.js';

export type DelayReason =
  | 'ON_TIME'
  | 'PAYMENT_PENDING'
  | 'PAYMENT_FAILED'
  | 'PREP_DELAY'
  | 'WAITING_FOR_RIDER'
  | 'RIDER_OFFLINE'
  | 'RIDER_EN_ROUTE'
  | 'ORDER_CANCELLED'
  | 'DELIVERED';

export interface OrderDispatchState {
  assigned_rider_id: string | null;
  active_offer_count: number;
}

export interface RiderLiveStatus {
  rider_id: string;
  is_online: boolean;
  location: Coordinates | null;
  eta_minutes: number | null;
  distance_meters: number | null;
}

export interface DelayClassification {
  reason: DelayReason;
  explanation: string;
  age_minutes: number;
}

export interface SupportToolsDependencies {
  createOrdersService: (accessToken: string) => OrdersService;
  locationStore?: RiderLocationStore;
  fetchFn?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const PREP_DELAY_THRESHOLD_MINUTES = 20;

/**
 * JSON-schema tool definitions ready to pass directly to Bedrock Claude,
 * OpenAI, or Gemini function/tool calling.
 */
export const SUPPORT_TOOL_DEFINITIONS = [
  {
    name: 'get_order_status',
    description:
      'Fetch the real current status, payment_status, total, timestamps, and items for an order. Never invent a status.',
    input_schema: {
      type: 'object',
      required: ['order_id'],
      properties: {
        order_id: { type: 'string', description: 'UUID of the order' },
      },
    },
  },
  {
    name: 'get_order_dispatch_state',
    description:
      'Check whether a rider has been assigned to the order and how many open rider offers exist.',
    input_schema: {
      type: 'object',
      required: ['order_id'],
      properties: {
        order_id: { type: 'string', description: 'UUID of the order' },
      },
    },
  },
  {
    name: 'get_rider_live_status',
    description:
      'Check if the assigned rider is currently online (pinged within 60s) and compute the current ETA to the delivery address.',
    input_schema: {
      type: 'object',
      required: ['rider_id'],
      properties: {
        rider_id: { type: 'string', description: 'UUID of the assigned rider' },
        delivery_lat: { type: 'number', description: 'Order delivery latitude' },
        delivery_lng: { type: 'number', description: 'Order delivery longitude' },
      },
    },
  },
  {
    name: 'classify_delay_reason',
    description:
      'Classify the operational delay reason deterministically from real order, dispatch, and rider data.',
    input_schema: {
      type: 'object',
      required: ['status', 'payment_status', 'created_at'],
      properties: {
        status: { type: 'string' },
        payment_status: { type: 'string' },
        created_at: { type: 'string' },
        assigned_rider_id: { type: 'string', nullable: true },
        rider_is_online: { type: 'boolean', nullable: true },
      },
    },
  },
] as const;

/**
 * Deterministic ops delay classifier. Never fabricates data or guesses.
 */
export function classifyDelayReason(input: {
  status: OrderStatus;
  payment_status: PaymentStatus;
  created_at: string;
  assigned_rider_id: string | null;
  rider_is_online: boolean | null;
  nowMs?: number;
}): DelayClassification {
  const nowMs = input.nowMs ?? Date.now();
  const createdMs = Date.parse(input.created_at);
  const ageMinutes = Number.isFinite(createdMs)
    ? Math.max(0, Math.floor((nowMs - createdMs) / 60_000))
    : 0;

  if (input.status === 'DELIVERED') {
    return {
      reason: 'DELIVERED',
      explanation: 'This order has already been delivered.',
      age_minutes: ageMinutes,
    };
  }
  if (input.status === 'CANCELLED') {
    return {
      reason: 'ORDER_CANCELLED',
      explanation: 'This order has been cancelled.',
      age_minutes: ageMinutes,
    };
  }
  if (input.status === 'PLACED' && input.payment_status === 'FAILED') {
    return {
      reason: 'PAYMENT_FAILED',
      explanation: 'Payment failed for this order, so the restaurant cannot accept it yet.',
      age_minutes: ageMinutes,
    };
  }
  if (input.status === 'PLACED' && input.payment_status !== 'SUCCEEDED') {
    return {
      reason: 'PAYMENT_PENDING',
      explanation: 'Waiting for payment confirmation before the restaurant can accept the order.',
      age_minutes: ageMinutes,
    };
  }
  if (input.status === 'ACCEPTED' && ageMinutes >= PREP_DELAY_THRESHOLD_MINUTES) {
    return {
      reason: 'PREP_DELAY',
      explanation: `The restaurant is still preparing this order (${ageMinutes} minutes since placement).`,
      age_minutes: ageMinutes,
    };
  }
  if (input.status === 'READY' && !input.assigned_rider_id) {
    return {
      reason: 'WAITING_FOR_RIDER',
      explanation: 'Food is ready and dispatch is searching for the nearest available rider.',
      age_minutes: ageMinutes,
    };
  }
  if (
    (input.status === 'READY' || input.status === 'PICKED_UP') &&
    input.assigned_rider_id &&
    input.rider_is_online === false
  ) {
    return {
      reason: 'RIDER_OFFLINE',
      explanation: 'The assigned rider has not sent a location update in the last 60 seconds.',
      age_minutes: ageMinutes,
    };
  }
  if (input.status === 'PICKED_UP') {
    return {
      reason: 'RIDER_EN_ROUTE',
      explanation: 'The rider has picked up the order and is on the way to the delivery address.',
      age_minutes: ageMinutes,
    };
  }

  return {
    reason: 'ON_TIME',
    explanation: `Order is progressing normally in ${input.status} state.`,
    age_minutes: ageMinutes,
  };
}

export function createSupportTools(deps: SupportToolsDependencies) {
  const fetchFn = deps.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));

  return {
    async getOrderStatus(orderId: string, accessToken: string): Promise<OrderDetails | null> {
      const result = await deps.createOrdersService(accessToken).getOrder(orderId);
      if (!result.ok) {
        return null;
      }
      return result.order;
    },

    async getOrderDispatchState(orderId: string): Promise<OrderDispatchState> {
      const baseUrl = getSupabaseProjectUrl();
      const headers = new Headers({ apikey: getSupabaseSecretKey() });

      const orderUrl = new URL('/rest/v1/orders', baseUrl);
      orderUrl.searchParams.set('id', `eq.${orderId}`);
      orderUrl.searchParams.set('select', 'assigned_rider_id');

      const offersUrl = new URL('/rest/v1/rider_offers', baseUrl);
      offersUrl.searchParams.set('order_id', `eq.${orderId}`);
      offersUrl.searchParams.set('status', 'eq.OFFERED');
      offersUrl.searchParams.set('select', 'id');

      const [orderRes, offersRes] = await Promise.all([
        fetchFn(orderUrl, { headers }),
        fetchFn(offersUrl, { headers }),
      ]);

      let assignedRiderId: string | null = null;
      if (orderRes.ok) {
        const rows = (await orderRes.json()) as Array<{ assigned_rider_id?: string | null }>;
        assignedRiderId = rows[0]?.assigned_rider_id ?? null;
      }

      let activeOfferCount = 0;
      if (offersRes.ok) {
        const rows = (await offersRes.json()) as Array<{ id?: string }>;
        activeOfferCount = rows.length;
      }

      return {
        assigned_rider_id: assignedRiderId,
        active_offer_count: activeOfferCount,
      };
    },

    async getRiderLiveStatus(
      riderId: string,
      deliveryCoords: Coordinates | null,
      nowMs = Date.now(),
    ): Promise<RiderLiveStatus> {
      if (!deps.locationStore) {
        return {
          rider_id: riderId,
          is_online: false,
          location: null,
          eta_minutes: null,
          distance_meters: null,
        };
      }

      const [isOnline, latest] = await Promise.all([
        deps.locationStore.isRiderOnline(riderId, nowMs),
        deps.locationStore.getLatestLocation(riderId),
      ]);

      const location =
        latest && (latest.lat !== 0 || latest.lng !== 0)
          ? { lat: latest.lat, lng: latest.lng }
          : null;
      const eta = calculateEta(location, deliveryCoords);

      return {
        rider_id: riderId,
        is_online: isOnline,
        location,
        eta_minutes: eta.eta_minutes,
        distance_meters: eta.distance_meters,
      };
    },

    classifyDelayReason,
  };
}
