import { z } from 'zod';
import { getSupabaseProjectUrl, getSupabaseSecretKey } from '../config/supabase.js';
import type { RiderOfferSummary } from '../riders/riders.contracts.js';
import type {
  CreateOfferResult,
  ExpireOfferResult,
  OfferRepository,
} from './dispatch.contracts.js';

const offerRowSchema = z.object({
  id: z.string().uuid(),
  order_id: z.string().uuid(),
  rider_id: z.string().uuid(),
});

const createOfferResultSchema = z.union([
  z.object({
    offer: z.object({
      offer_id: z.string().uuid(),
      order_id: z.string().uuid(),
      rider_id: z.string().uuid(),
      expires_at: z.string(),
    }),
  }),
  z.object({
    error: z.enum([
      'ORDER_NOT_FOUND',
      'ORDER_NOT_DISPATCHABLE',
      'ORDER_ALREADY_OFFERED',
      'RIDER_NOT_FOUND',
      'RIDER_AT_CAPACITY',
      'OFFER_CONFLICT',
    ]),
  }),
]);

const expireOfferResultSchema = z.union([
  z.object({
    expired: z.literal(true),
    order_id: z.string().uuid(),
    rider_id: z.string().uuid(),
  }),
  z.object({
    expired: z.literal(false),
  }),
]);

export const acceptOfferResultSchema = z.union([
  z.object({
    assigned: z.literal(true),
    order_id: z.string().uuid(),
    offer_id: z.string().uuid(),
    rider_id: z.string().uuid(),
  }),
  z.object({
    error: z.enum([
      'OFFER_NOT_FOUND',
      'OFFER_NOT_ACTIVE',
      'OFFER_EXPIRED',
      'ORDER_ALREADY_ASSIGNED',
      'RIDER_AT_CAPACITY',
    ]),
  }),
]);

export type AcceptOfferResult = z.infer<typeof acceptOfferResultSchema>;

export interface SupabaseOfferRepository extends OfferRepository {
  getActiveOffersForRider(riderId: string): Promise<RiderOfferSummary[]>;
  acceptOffer(riderId: string, offerId: string): Promise<AcceptOfferResult>;
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const dynamicFetch: FetchFn = (input, init) => globalThis.fetch(input, init);

export function createSupabaseOfferRepository(
  fetchFn: FetchFn = dynamicFetch,
): SupabaseOfferRepository {
  function headers(json = false): Headers {
    const h = new Headers({ apikey: getSupabaseSecretKey() });
    if (json) {
      h.set('Content-Type', 'application/json');
    }
    return h;
  }

  return {
    async getOfferedRiderIds(orderId: string): Promise<string[]> {
      const url = new URL('/rest/v1/rider_offers', getSupabaseProjectUrl());
      url.searchParams.set('order_id', `eq.${orderId}`);
      url.searchParams.set('select', 'id,order_id,rider_id');

      const response = await fetchFn(url, { headers: headers() });
      if (!response.ok) {
        return [];
      }
      const parsed = z.array(offerRowSchema).safeParse(await response.json());
      return parsed.success ? parsed.data.map((row) => row.rider_id) : [];
    },

    async getActiveOffersForRider(riderId: string): Promise<RiderOfferSummary[]> {
      const url = new URL('/rest/v1/rider_offers', getSupabaseProjectUrl());
      url.searchParams.set('rider_id', `eq.${riderId}`);
      url.searchParams.set('status', 'eq.OFFERED');
      url.searchParams.set('expires_at', `gt.${new Date().toISOString()}`);
      url.searchParams.set('select', 'id,order_id,rider_id');

      const response = await fetchFn(url, { headers: headers() });
      if (!response.ok) {
        return [];
      }
      const parsed = z.array(offerRowSchema).safeParse(await response.json());
      if (!parsed.success) {
        return [];
      }
      return parsed.data.map((row) => ({ offer_id: row.id, order_id: row.order_id }));
    },

    async createOffer(
      orderId: string,
      riderId: string,
      ttlSeconds: number,
    ): Promise<CreateOfferResult> {
      const url = new URL('/rest/v1/rpc/create_rider_offer', getSupabaseProjectUrl());
      const response = await fetchFn(url, {
        method: 'POST',
        headers: headers(true),
        body: JSON.stringify({
          p_order_id: orderId,
          p_rider_id: riderId,
          p_ttl_seconds: ttlSeconds,
        }),
      });
      if (!response.ok) {
        return { ok: false, error: 'OFFER_CONFLICT' };
      }
      const parsed = createOfferResultSchema.safeParse(await response.json());
      if (!parsed.success) {
        return { ok: false, error: 'OFFER_CONFLICT' };
      }
      if ('error' in parsed.data) {
        return { ok: false, error: parsed.data.error };
      }
      return { ok: true, offer: parsed.data.offer };
    },

    async acceptOffer(riderId: string, offerId: string): Promise<AcceptOfferResult> {
      const url = new URL('/rest/v1/rpc/accept_rider_offer', getSupabaseProjectUrl());
      const response = await fetchFn(url, {
        method: 'POST',
        headers: headers(true),
        body: JSON.stringify({
          p_rider_id: riderId,
          p_offer_id: offerId,
        }),
      });
      if (!response.ok) {
        return { error: 'OFFER_NOT_ACTIVE' };
      }
      const parsed = acceptOfferResultSchema.safeParse(await response.json());
      if (!parsed.success) {
        return { error: 'OFFER_NOT_ACTIVE' };
      }
      return parsed.data;
    },

    async expireOffer(offerId: string): Promise<ExpireOfferResult> {
      const url = new URL('/rest/v1/rpc/expire_rider_offer', getSupabaseProjectUrl());
      const response = await fetchFn(url, {
        method: 'POST',
        headers: headers(true),
        body: JSON.stringify({ p_offer_id: offerId }),
      });
      if (!response.ok) {
        return { expired: false };
      }
      const parsed = expireOfferResultSchema.safeParse(await response.json());
      return parsed.success ? parsed.data : { expired: false };
    },
  };
}
