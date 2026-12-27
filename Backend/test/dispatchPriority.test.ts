import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DISPATCH_RADIUS_METERS } from '../src/dispatch/dispatch.contracts.js';
import {
  calculateDispatchPriority,
  SURGE_RADIUS_METERS,
} from '../src/dispatch/dispatch.priority.js';

test('older waiting order gets higher BullMQ priority (lower number)', () => {
  const fresh = calculateDispatchPriority({
    readyWaitMinutes: 0,
    retryAttempt: 0,
    waitingOrdersInZone: 2,
    freeRidersInZone: 5,
  });
  const older = calculateDispatchPriority({
    readyWaitMinutes: 10,
    retryAttempt: 0,
    waitingOrdersInZone: 2,
    freeRidersInZone: 5,
  });

  assert.ok(older.bullmqPriority < fresh.bullmqPriority);
  assert.equal(fresh.isSurge, false);
  assert.equal(fresh.searchRadiusMeters, DISPATCH_RADIUS_METERS);
  assert.equal(fresh.allowBatching, false);
});

test('retries bump priority so timed-out orders do not starve', () => {
  const firstTry = calculateDispatchPriority({
    readyWaitMinutes: 2,
    retryAttempt: 0,
    waitingOrdersInZone: 2,
    freeRidersInZone: 5,
  });
  const retried = calculateDispatchPriority({
    readyWaitMinutes: 2,
    retryAttempt: 2,
    waitingOrdersInZone: 2,
    freeRidersInZone: 5,
  });

  assert.ok(retried.bullmqPriority < firstTry.bullmqPriority);
});

test('surge mode activates only when waiting orders exceed free riders', () => {
  const balanced = calculateDispatchPriority({
    readyWaitMinutes: 1,
    retryAttempt: 0,
    waitingOrdersInZone: 5,
    freeRidersInZone: 5,
  });
  assert.equal(balanced.isSurge, false);
  assert.equal(balanced.searchRadiusMeters, DISPATCH_RADIUS_METERS);
  assert.equal(balanced.allowBatching, false);

  const surge = calculateDispatchPriority({
    readyWaitMinutes: 1,
    retryAttempt: 0,
    waitingOrdersInZone: 6,
    freeRidersInZone: 5,
  });
  assert.equal(surge.isSurge, true);
  assert.equal(surge.searchRadiusMeters, SURGE_RADIUS_METERS);
  assert.equal(surge.allowBatching, true);
});
