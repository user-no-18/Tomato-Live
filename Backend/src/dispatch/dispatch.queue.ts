import type { Queue } from 'bullmq';
import type { Coordinates } from '../riders/riders.contracts.js';
import type { DispatchQueue } from './dispatch.contracts.js';

export const DISPATCH_QUEUE_NAME = 'order-dispatch';

export type DispatchJobName = 'dispatch-order' | 'offer-timeout' | 'dispatch-retry';

export interface DispatchOrderJobData {
  orderId: string;
  restaurantLocation: Coordinates;
  attempt?: number;
}

export interface OfferTimeoutJobData {
  orderId: string;
  offerId: string;
  restaurantLocation: Coordinates;
}

export interface ExtendedDispatchQueue extends DispatchQueue {
  enqueueDispatchOrder(orderId: string, restaurantLocation: Coordinates): Promise<void>;
}

/**
 * Adapts a BullMQ Queue instance to the DispatchQueue contract so the
 * dispatch service stays decoupled from BullMQ internals and easy to test.
 */
export function createBullMQDispatchQueue(queue: Pick<Queue, 'add'>): ExtendedDispatchQueue {
  return {
    async enqueueDispatchOrder(orderId, restaurantLocation) {
      await queue.add(
        'dispatch-order' satisfies DispatchJobName,
        { orderId, restaurantLocation, attempt: 1 } satisfies DispatchOrderJobData,
        {
          // Deterministic jobId prevents duplicate dispatch jobs for the same order.
          jobId: `dispatch-order:${orderId}`,
          removeOnComplete: true,
          removeOnFail: 100,
        },
      );
    },

    async scheduleOfferTimeout(payload, delayMs) {
      await queue.add('offer-timeout' satisfies DispatchJobName, payload, {
        delay: delayMs,
        jobId: `offer-timeout:${payload.offerId}`,
        removeOnComplete: true,
        removeOnFail: 100,
      });
    },

    async scheduleDispatchRetry(payload, delayMs) {
      await queue.add('dispatch-retry' satisfies DispatchJobName, payload, {
        delay: delayMs,
        jobId: `dispatch-retry:${payload.orderId}:${payload.attempt}`,
        removeOnComplete: true,
        removeOnFail: 100,
      });
    },
  };
}
