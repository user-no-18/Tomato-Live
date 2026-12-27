import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDispatchService } from '../src/dispatch/dispatch.service.js';
import {
  DISPATCH_RETRY_DELAY_MS,
  MAX_DISPATCH_ATTEMPTS,
  OFFER_TTL_SECONDS,
  type DispatchQueue,
  type OfferRepository,
} from '../src/dispatch/dispatch.contracts.js';
import type { NearbyRider, RiderLocationStore } from '../src/riders/riders.contracts.js';

const ORDER_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const RIDER_1 = '30000000-0000-4000-8000-000000000001';
const RIDER_2 = '30000000-0000-4000-8000-000000000002';
const RESTAURANT_LOC = { lat: 12.9716, lng: 77.5946 };

function fakeLocationStore(riders: NearbyRider[]): RiderLocationStore {
  return {
    async recordPing() {},
    async getLatestLocation() {
      return null;
    },
    async findNearbyOnlineRiders() {
      return riders;
    },
    async isRiderOnline() {
      return true;
    },
  };
}

test('offers order to nearest online rider and schedules 30s timeout', async () => {
  const scheduledTimeouts: Array<{ offerId: string; delayMs: number }> = [];
  const queue: DispatchQueue = {
    async scheduleOfferTimeout(payload, delayMs) {
      scheduledTimeouts.push({ offerId: payload.offerId, delayMs });
    },
    async scheduleDispatchRetry() {},
  };
  const offers: OfferRepository = {
    async getOfferedRiderIds() {
      return [];
    },
    async createOffer(orderId, riderId) {
      return {
        ok: true,
        offer: {
          offer_id: 'offer-1',
          order_id: orderId,
          rider_id: riderId,
          expires_at: new Date(Date.now() + 30_000).toISOString(),
        },
      };
    },
    async expireOffer() {
      return { expired: false };
    },
  };

  const service = createDispatchService(
    fakeLocationStore([
      { riderId: RIDER_1, distanceMeters: 200, coordinates: RESTAURANT_LOC, lastPingAtMs: Date.now() },
      { riderId: RIDER_2, distanceMeters: 500, coordinates: RESTAURANT_LOC, lastPingAtMs: Date.now() },
    ]),
    offers,
    queue,
  );

  const result = await service.dispatchOrder(ORDER_ID, RESTAURANT_LOC);
  assert.deepEqual(result, { status: 'OFFERED', offerId: 'offer-1', riderId: RIDER_1 });
  assert.deepEqual(scheduledTimeouts, [
    { offerId: 'offer-1', delayMs: OFFER_TTL_SECONDS * 1000 },
  ]);
});

test('skips already-offered and at-capacity riders, falls back to retry queue', async () => {
  const retries: Array<{ attempt: number; delayMs: number }> = [];
  const queue: DispatchQueue = {
    async scheduleOfferTimeout() {},
    async scheduleDispatchRetry(payload, delayMs) {
      retries.push({ attempt: payload.attempt, delayMs });
    },
  };
  const offers: OfferRepository = {
    async getOfferedRiderIds() {
      return [RIDER_1];
    },
    async createOffer() {
      return { ok: false, error: 'RIDER_AT_CAPACITY' };
    },
    async expireOffer() {
      return { expired: false };
    },
  };

  const service = createDispatchService(
    fakeLocationStore([
      { riderId: RIDER_1, distanceMeters: 100, coordinates: RESTAURANT_LOC, lastPingAtMs: Date.now() },
      { riderId: RIDER_2, distanceMeters: 400, coordinates: RESTAURANT_LOC, lastPingAtMs: Date.now() },
    ]),
    offers,
    queue,
  );

  const retry = await service.dispatchOrder(ORDER_ID, RESTAURANT_LOC, 1);
  assert.deepEqual(retry, { status: 'RETRY_SCHEDULED', attempt: 2 });
  assert.deepEqual(retries, [{ attempt: 2, delayMs: DISPATCH_RETRY_DELAY_MS }]);

  const exhausted = await service.dispatchOrder(ORDER_ID, RESTAURANT_LOC, MAX_DISPATCH_ATTEMPTS);
  assert.deepEqual(exhausted, { status: 'EXHAUSTED' });
});

test('offer timeout expires offer and dispatches to next closest rider', async () => {
  const offered = new Set<string>([RIDER_1]);
  const queue: DispatchQueue = {
    async scheduleOfferTimeout() {},
    async scheduleDispatchRetry() {},
  };
  const offers: OfferRepository = {
    async getOfferedRiderIds() {
      return [...offered];
    },
    async createOffer(orderId, riderId) {
      offered.add(riderId);
      return {
        ok: true,
        offer: {
          offer_id: 'offer-2',
          order_id: orderId,
          rider_id: riderId,
          expires_at: new Date(Date.now() + 30_000).toISOString(),
        },
      };
    },
    async expireOffer() {
      return { expired: true, order_id: ORDER_ID, rider_id: RIDER_1 };
    },
  };

  const service = createDispatchService(
    fakeLocationStore([
      { riderId: RIDER_1, distanceMeters: 100, coordinates: RESTAURANT_LOC, lastPingAtMs: Date.now() },
      { riderId: RIDER_2, distanceMeters: 400, coordinates: RESTAURANT_LOC, lastPingAtMs: Date.now() },
    ]),
    offers,
    queue,
  );

  const result = await service.handleOfferTimeout(ORDER_ID, 'offer-1', RESTAURANT_LOC);
  assert.deepEqual(result, { status: 'OFFERED', offerId: 'offer-2', riderId: RIDER_2 });
});
