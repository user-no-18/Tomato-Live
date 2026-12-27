import type { Coordinates } from '../riders/riders.contracts.js';

export const DISPATCH_RADIUS_METERS = 5000;
export const OFFER_TTL_SECONDS = 30;
export const DISPATCH_RETRY_DELAY_MS = 10_000;
export const MAX_DISPATCH_ATTEMPTS = 12;

export interface CreatedOffer {
  offer_id: string;
  order_id: string;
  rider_id: string;
  expires_at: string;
}

export type CreateOfferResult =
  | { ok: true; offer: CreatedOffer }
  | {
      ok: false;
      error:
        | 'ORDER_NOT_FOUND'
        | 'ORDER_NOT_DISPATCHABLE'
        | 'ORDER_ALREADY_OFFERED'
        | 'RIDER_NOT_FOUND'
        | 'RIDER_AT_CAPACITY'
        | 'OFFER_CONFLICT';
    };

export type ExpireOfferResult =
  | { expired: true; order_id: string; rider_id: string }
  | { expired: false };

export interface OfferRepository {
  getOfferedRiderIds(orderId: string): Promise<string[]>;
  createOffer(
    orderId: string,
    riderId: string,
    ttlSeconds: number,
  ): Promise<CreateOfferResult>;
  expireOffer(offerId: string): Promise<ExpireOfferResult>;
}

export interface DispatchQueue {
  scheduleOfferTimeout(
    payload: { orderId: string; offerId: string; restaurantLocation: Coordinates },
    delayMs: number,
  ): Promise<void>;
  scheduleDispatchRetry(
    payload: { orderId: string; restaurantLocation: Coordinates; attempt: number },
    delayMs: number,
  ): Promise<void>;
}
