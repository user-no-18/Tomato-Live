import 'dotenv/config';
import { Queue } from 'bullmq';
import { createClient } from 'redis';
import { getRedisConfig } from './config/redis.js';
import {
  createBullMQDispatchQueue,
  DISPATCH_QUEUE_NAME,
} from './dispatch/dispatch.queue.js';
import { createSupabaseOfferRepository } from './dispatch/dispatch.repository.js';
import { createDispatchService } from './dispatch/dispatch.service.js';
import { startDispatchWorker } from './dispatch/dispatch.worker.js';
import {
  createRedisRiderLocationStore,
  pruneStaleRiders,
  type RiderRedisClient,
} from './riders/riders.repository.js';

const PRUNE_INTERVAL_MS = 30_000;
const WORKER_CONCURRENCY = Number(process.env.DISPATCH_WORKER_CONCURRENCY ?? 10);

async function main(): Promise<void> {
  const { url } = getRedisConfig();
  const redisUrl = url.toString();

  // Dedicated Redis client for GEOSEARCH and riders:last_ping freshness tracking.
  const redisClient = createClient({ url: redisUrl });
  redisClient.on('error', (err) => {
    console.error('[dispatch-worker] Redis client error:', err.message);
  });
  await redisClient.connect();

  const riderRedis = redisClient as unknown as RiderRedisClient;
  const locationStore = createRedisRiderLocationStore(riderRedis);
  const offerRepository = createSupabaseOfferRepository();

  // BullMQ manages its own ioredis connection using the same REDIS_URL.
  const connection = { url: redisUrl };
  const bullQueue = new Queue(DISPATCH_QUEUE_NAME, { connection });
  const dispatchQueue = createBullMQDispatchQueue(bullQueue);

  const dispatchService = createDispatchService(
    locationStore,
    offerRepository,
    dispatchQueue,
  );

  const worker = startDispatchWorker(
    connection,
    dispatchService,
    Number.isInteger(WORKER_CONCURRENCY) && WORKER_CONCURRENCY > 0
      ? WORKER_CONCURRENCY
      : 10,
  );

  // Periodically remove riders silent for >= 60s from Redis GEO & last_ping sets.
  const pruneTimer = setInterval(() => {
    void pruneStaleRiders(riderRedis, Date.now()).catch((err: unknown) => {
      console.error('[dispatch-worker] Failed to prune stale riders:', err);
    });
  }, PRUNE_INTERVAL_MS);

  console.log(`[dispatch-worker] Listening on queue "${DISPATCH_QUEUE_NAME}"`);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[dispatch-worker] Received ${signal}, shutting down...`);
    clearInterval(pruneTimer);
    await worker.close();
    await bullQueue.close();
    await redisClient.quit();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

void main().catch((err: unknown) => {
  console.error('[dispatch-worker] Fatal startup error:', err);
  process.exit(1);
});
