import assert from 'node:assert/strict';
import { test } from 'node:test';

/**
 * In-memory atomic simulation of `public.accept_rider_offer` enforcing the
 * exact same lock semantics (`orders` -> `rider_offers` -> `riders`) and
 * invariants:
 *   1. Zero double assignment (one order -> at most one rider).
 *   2. Zero capacity overflow (active_orders never exceeds capacity).
 *   3. Expired offers are always rejected even before background cleanup.
 */

interface OrderRow {
  id: string;
  status: 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';
  assignedRiderId: string | null;
}

interface OfferRow {
  id: string;
  orderId: string;
  riderId: string;
  status: 'OFFERED' | 'ACCEPTED' | 'EXPIRED';
  expiresAtMs: number;
}

interface RiderRow {
  id: string;
  capacity: number;
  activeOrders: number;
}

function createAtomicAcceptSimulator(
  orders: Map<string, OrderRow>,
  offers: Map<string, OfferRow>,
  riders: Map<string, RiderRow>,
) {
  let lockChain = Promise.resolve();

  function withLock<T>(fn: () => T): Promise<T> {
    const next = lockChain.then(fn, fn);
    lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return function acceptOffer(riderId: string, offerId: string, nowMs = Date.now()) {
    return withLock(() => {
      const offer = offers.get(offerId);
      if (!offer || offer.riderId !== riderId) {
        return { error: 'OFFER_NOT_FOUND' as const };
      }
      if (offer.status !== 'OFFERED') {
        return { error: 'OFFER_NOT_ACTIVE' as const };
      }
      if (offer.expiresAtMs <= nowMs) {
        offer.status = 'EXPIRED';
        return { error: 'OFFER_EXPIRED' as const };
      }

      const order = orders.get(offer.orderId);
      if (!order || order.status !== 'READY' || order.assignedRiderId !== null) {
        return { error: 'ORDER_ALREADY_ASSIGNED' as const };
      }

      const rider = riders.get(riderId);
      if (!rider || rider.activeOrders >= rider.capacity) {
        return { error: 'RIDER_AT_CAPACITY' as const };
      }

      offer.status = 'ACCEPTED';
      order.assignedRiderId = riderId;
      rider.activeOrders += 1;

      return { assigned: true as const, order_id: order.id, offer_id: offer.id, rider_id: riderId };
    });
  };
}

test('Promise.all: two riders accepting the same order yields exactly one winner', async () => {
  const now = Date.now();
  const orders = new Map<string, OrderRow>([
    ['order-1', { id: 'order-1', status: 'READY', assignedRiderId: null }],
  ]);
  const offers = new Map<string, OfferRow>([
    ['offer-a', { id: 'offer-a', orderId: 'order-1', riderId: 'rider-a', status: 'OFFERED', expiresAtMs: now + 30_000 }],
    ['offer-b', { id: 'offer-b', orderId: 'order-1', riderId: 'rider-b', status: 'OFFERED', expiresAtMs: now + 30_000 }],
  ]);
  const riders = new Map<string, RiderRow>([
    ['rider-a', { id: 'rider-a', capacity: 2, activeOrders: 0 }],
    ['rider-b', { id: 'rider-b', capacity: 2, activeOrders: 0 }],
  ]);

  const accept = createAtomicAcceptSimulator(orders, offers, riders);
  const results = await Promise.all([
    accept('rider-a', 'offer-a', now),
    accept('rider-b', 'offer-b', now),
  ]);

  const winners = results.filter((r) => 'assigned' in r && r.assigned);
  const losers = results.filter((r) => 'error' in r);

  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal((losers[0] as { error: string }).error, 'ORDER_ALREADY_ASSIGNED');
  assert.equal(orders.get('order-1')?.assignedRiderId !== null, true);
  assert.equal(
    (riders.get('rider-a')?.activeOrders ?? 0) + (riders.get('rider-b')?.activeOrders ?? 0),
    1,
  );
});

test('Promise.all: rider with 1 free slot accepting 2 orders never exceeds capacity', async () => {
  const now = Date.now();
  const orders = new Map<string, OrderRow>([
    ['order-1', { id: 'order-1', status: 'READY', assignedRiderId: null }],
    ['order-2', { id: 'order-2', status: 'READY', assignedRiderId: null }],
  ]);
  const offers = new Map<string, OfferRow>([
    ['offer-1', { id: 'offer-1', orderId: 'order-1', riderId: 'rider-a', status: 'OFFERED', expiresAtMs: now + 30_000 }],
    ['offer-2', { id: 'offer-2', orderId: 'order-2', riderId: 'rider-a', status: 'OFFERED', expiresAtMs: now + 30_000 }],
  ]);
  const riders = new Map<string, RiderRow>([
    ['rider-a', { id: 'rider-a', capacity: 1, activeOrders: 0 }],
  ]);

  const accept = createAtomicAcceptSimulator(orders, offers, riders);
  const results = await Promise.all([
    accept('rider-a', 'offer-1', now),
    accept('rider-a', 'offer-2', now),
  ]);

  const winners = results.filter((r) => 'assigned' in r && r.assigned);
  const losers = results.filter((r) => 'error' in r);

  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal((losers[0] as { error: string }).error, 'RIDER_AT_CAPACITY');
  assert.equal(riders.get('rider-a')?.activeOrders, 1);
});

test('late accept at exact 30s expiry boundary is rejected', async () => {
  const now = Date.now();
  const orders = new Map<string, OrderRow>([
    ['order-1', { id: 'order-1', status: 'READY', assignedRiderId: null }],
  ]);
  const offers = new Map<string, OfferRow>([
    ['offer-1', { id: 'offer-1', orderId: 'order-1', riderId: 'rider-a', status: 'OFFERED', expiresAtMs: now }],
  ]);
  const riders = new Map<string, RiderRow>([
    ['rider-a', { id: 'rider-a', capacity: 1, activeOrders: 0 }],
  ]);

  const accept = createAtomicAcceptSimulator(orders, offers, riders);
  const result = await accept('rider-a', 'offer-1', now);
  assert.deepEqual(result, { error: 'OFFER_EXPIRED' });
  assert.equal(orders.get('order-1')?.assignedRiderId, null);
  assert.equal(riders.get('rider-a')?.activeOrders, 0);
});
