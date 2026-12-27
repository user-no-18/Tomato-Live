import type { Coordinates, RiderLocationStore } from '../riders/riders.contracts.js';
import {
  DISPATCH_RETRY_DELAY_MS,
  MAX_DISPATCH_ATTEMPTS,
  OFFER_TTL_SECONDS,
  type DispatchQueue,
  type OfferRepository,
} from './dispatch.contracts.js';
import { calculateDispatchPriority } from './dispatch.priority.js';

export type DispatchOutcome =
  | { status: 'OFFERED'; offerId: string; riderId: string }
  | { status: 'RETRY_SCHEDULED'; attempt: number }
  | { status: 'EXHAUSTED' }
  | { status: 'SKIPPED'; reason: string };

export interface DispatchService {
  dispatchOrder(
    orderId: string,
    restaurantLocation: Coordinates,
    attempt?: number,
    nowMs?: number,
  ): Promise<DispatchOutcome>;
  handleOfferTimeout(
    orderId: string,
    offerId: string,
    restaurantLocation: Coordinates,
    nowMs?: number,
  ): Promise<DispatchOutcome>;
}

export function createDispatchService(
  locationStore: RiderLocationStore,
  offers: OfferRepository,
  queue: DispatchQueue,
): DispatchService {
  async function dispatchOrder(
    orderId: string,
    restaurantLocation: Coordinates,
    attempt = 1,
    nowMs = Date.now(),
  ): Promise<DispatchOutcome> {
    const priority = calculateDispatchPriority({
      readyWaitMinutes: 0,
      retryAttempt: Math.max(0, attempt - 1),
      waitingOrdersInZone: 0,
      freeRidersInZone: 0,
    });

    const [nearby, alreadyOffered] = await Promise.all([
      locationStore.findNearbyOnlineRiders(
        restaurantLocation,
        priority.searchRadiusMeters,
        nowMs,
        25,
      ),
      offers.getOfferedRiderIds(orderId),
    ]);

    const excluded = new Set(alreadyOffered);

    for (const candidate of nearby) {
      if (excluded.has(candidate.riderId)) {
        continue;
      }

      const created = await offers.createOffer(
        orderId,
        candidate.riderId,
        OFFER_TTL_SECONDS,
      );
      if (created.ok) {
        await queue.scheduleOfferTimeout(
          {
            orderId,
            offerId: created.offer.offer_id,
            restaurantLocation,
          },
          OFFER_TTL_SECONDS * 1000,
        );
        return {
          status: 'OFFERED',
          offerId: created.offer.offer_id,
          riderId: candidate.riderId,
        };
      }

      if (
        created.error === 'ORDER_NOT_DISPATCHABLE' ||
        created.error === 'ORDER_ALREADY_OFFERED' ||
        created.error === 'ORDER_NOT_FOUND'
      ) {
        return { status: 'SKIPPED', reason: created.error };
      }
    }

    if (attempt >= MAX_DISPATCH_ATTEMPTS) {
      return { status: 'EXHAUSTED' };
    }

    await queue.scheduleDispatchRetry(
      { orderId, restaurantLocation, attempt: attempt + 1 },
      DISPATCH_RETRY_DELAY_MS,
    );
    return { status: 'RETRY_SCHEDULED', attempt: attempt + 1 };
  }

  async function handleOfferTimeout(
    orderId: string,
    offerId: string,
    restaurantLocation: Coordinates,
    nowMs = Date.now(),
  ): Promise<DispatchOutcome> {
    const expired = await offers.expireOffer(offerId);
    if (!expired.expired) {
      return { status: 'SKIPPED', reason: 'OFFER_ALREADY_RESOLVED' };
    }

    return dispatchOrder(orderId, restaurantLocation, 1, nowMs);
  }

  return { dispatchOrder, handleOfferTimeout };
}
