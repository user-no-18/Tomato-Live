import { Worker, type ConnectionOptions, type Job } from 'bullmq';
import type { DispatchService } from './dispatch.service.js';
import {
  DISPATCH_QUEUE_NAME,
  type DispatchJobName,
  type DispatchOrderJobData,
  type OfferTimeoutJobData,
} from './dispatch.queue.js';

export type DispatchJobData = DispatchOrderJobData | OfferTimeoutJobData;

/**
 * Processes a single BullMQ dispatch job. Exported separately so job routing
 * can be unit-tested without opening a real Redis connection.
 */
export async function processDispatchJob(
  name: DispatchJobName,
  data: DispatchJobData,
  dispatchService: DispatchService,
): Promise<unknown> {
  switch (name) {
    case 'dispatch-order':
    case 'dispatch-retry': {
      const payload = data as DispatchOrderJobData;
      return dispatchService.dispatchOrder(
        payload.orderId,
        payload.restaurantLocation,
        payload.attempt ?? 1,
      );
    }
    case 'offer-timeout': {
      const payload = data as OfferTimeoutJobData;
      return dispatchService.handleOfferTimeout(
        payload.orderId,
        payload.offerId,
        payload.restaurantLocation,
      );
    }
  }
}

/**
 * Starts the BullMQ Worker consuming `order-dispatch` jobs.
 * Uses the provided Redis connection (e.g. `{ url: process.env.REDIS_URL }`).
 */
export function startDispatchWorker(
  connection: ConnectionOptions,
  dispatchService: DispatchService,
  concurrency = 10,
): Worker<DispatchJobData, unknown, DispatchJobName> {
  const worker = new Worker<DispatchJobData, unknown, DispatchJobName>(
    DISPATCH_QUEUE_NAME,
    async (job: Job<DispatchJobData, unknown, DispatchJobName>) => {
      return processDispatchJob(job.name, job.data, dispatchService);
    },
    {
      connection,
      concurrency,
    },
  );

  worker.on('failed', (job, err) => {
    console.error(`[dispatch-worker] Job ${job?.id ?? 'unknown'} (${job?.name}) failed:`, err.message);
  });

  return worker;
}
