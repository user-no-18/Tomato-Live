import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateEta } from '../src/tracking/tracking.eta.js';
import { createInMemoryTrackingBroadcaster } from '../src/tracking/tracking.broadcaster.js';
import type { TrackingEvent } from '../src/tracking/tracking.contracts.js';

const ORDER_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const ORDER_B = 'bbbbbbbb-0000-4000-8000-000000000002';

test('calculateEta computes distance and minutes, returns null when coords are missing', () => {
  const estimate = calculateEta(
    { lat: 12.9716, lng: 77.5946 },
    { lat: 12.9756, lng: 77.6066 },
    25,
  );
  assert.ok(estimate.distance_meters !== null && estimate.distance_meters > 1000);
  assert.ok(estimate.eta_minutes !== null && estimate.eta_minutes >= 3);

  assert.deepEqual(calculateEta(null, { lat: 12.9756, lng: 77.6066 }), {
    distance_meters: null,
    eta_minutes: null,
  });
  assert.deepEqual(calculateEta({ lat: 12.9716, lng: 77.5946 }, undefined), {
    distance_meters: null,
    eta_minutes: null,
  });
});

test('broadcaster isolates subscribers by orderId and cleans up empty sets on unsubscribe', async () => {
  const broadcaster = createInMemoryTrackingBroadcaster();
  const receivedA: TrackingEvent[] = [];
  const receivedB: TrackingEvent[] = [];

  const unsubA = broadcaster.subscribe(ORDER_A, (event) => receivedA.push(event));
  const unsubB = broadcaster.subscribe(ORDER_B, (event) => receivedB.push(event));
  assert.equal(broadcaster.activeOrderCount(), 2);

  await broadcaster.publish({
    type: 'status',
    order_id: ORDER_A,
    status: 'PICKED_UP',
    timestamp: new Date().toISOString(),
  });

  assert.equal(receivedA.length, 1);
  assert.equal(receivedB.length, 0);

  unsubA();
  assert.equal(broadcaster.activeOrderCount(), 1);

  await broadcaster.publish({
    type: 'location',
    order_id: ORDER_A,
    rider_id: '30000000-0000-4000-8000-000000000001',
    location: { lat: 12.972, lng: 77.595 },
    timestamp: new Date().toISOString(),
  });
  assert.equal(receivedA.length, 1);

  unsubB();
  assert.equal(broadcaster.activeOrderCount(), 0);
});
