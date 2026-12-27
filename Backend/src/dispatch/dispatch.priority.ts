import { DISPATCH_RADIUS_METERS } from './dispatch.contracts.js';

export const SURGE_RADIUS_METERS = 8_000;
export const MAX_WAIT_PRIORITY_POINTS = 60;
export const RETRY_PRIORITY_POINTS = 10;

export interface DispatchPriorityInput {
  /** Number of minutes the order has been sitting in READY state. */
  readyWaitMinutes: number;
  /** Number of previous failed/expired dispatch attempts (0 for first try). */
  retryAttempt: number;
  /** Number of READY unassigned orders currently waiting in the same zone. */
  waitingOrdersInZone: number;
  /** Number of free online riders currently available in the same zone. */
  freeRidersInZone: number;
}

export interface DispatchPriorityDecision {
  /** BullMQ priority (lower number = processed earlier, minimum 1). */
  bullmqPriority: number;
  /** True when waiting orders strictly outnumber free online riders. */
  isSurge: boolean;
  /** Search radius to pass to Redis GEOSEARCH. */
  searchRadiusMeters: number;
  /** True when riders with 1/2 capacity should be offered a second nearby order. */
  allowBatching: boolean;
}

/**
 * Deterministic surge-aware dispatch policy:
 *  - Queue order: longest waiting READY order first + retry bump (never favors high basket price).
 *  - Surge mode (waitingOrdersInZone > freeRidersInZone): widens radius (5km -> 8km)
 *    and enables 2-order batching for riders with remaining capacity.
 */
export function calculateDispatchPriority(
  input: DispatchPriorityInput,
): DispatchPriorityDecision {
  const waitMinutes = Math.max(0, Math.floor(input.readyWaitMinutes));
  const retries = Math.max(0, Math.floor(input.retryAttempt));
  const waiting = Math.max(0, Math.floor(input.waitingOrdersInZone));
  const freeRiders = Math.max(0, Math.floor(input.freeRidersInZone));

  const waitPoints = Math.min(MAX_WAIT_PRIORITY_POINTS, waitMinutes * 2);
  const retryPoints = Math.min(30, retries * RETRY_PRIORITY_POINTS);
  const totalScore = waitPoints + retryPoints;

  // BullMQ treats lower numbers as higher priority (1 = highest).
  const bullmqPriority = Math.max(1, 100 - totalScore);
  const isSurge = waiting > freeRiders;

  return {
    bullmqPriority,
    isSurge,
    searchRadiusMeters: isSurge ? SURGE_RADIUS_METERS : DISPATCH_RADIUS_METERS,
    allowBatching: isSurge,
  };
}
