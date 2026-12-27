import { Queue } from 'bullmq';
import { createClient } from 'redis';
import { createApp, type AppDependencies } from './app.js';
import { getRedisConfig, isRedisConfigured } from './config/redis.js';
import { getSupabaseProjectUrl, getSupabaseSecretKey } from './config/supabase.js';
import {
  createBullMQDispatchQueue,
  DISPATCH_QUEUE_NAME,
} from './dispatch/dispatch.queue.js';
import { createSupabaseOfferRepository } from './dispatch/dispatch.repository.js';
import {
  createRedisRiderLocationStore,
  type RiderRedisClient,
} from './riders/riders.repository.js';
import { createRidersService } from './riders/riders.service.js';
import { createInMemoryTrackingBroadcaster } from './tracking/tracking.broadcaster.js';
import { calculateEta } from './tracking/tracking.eta.js';
import type { Coordinates } from './riders/riders.contracts.js';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

async function fetchOrderRestaurantLocation(
  orderId: string,
): Promise<{ lat: number; lng: number } | null> {
  const baseUrl = getSupabaseProjectUrl();
  const headers = new Headers({ apikey: getSupabaseSecretKey() });

  const orderUrl = new URL('/rest/v1/orders', baseUrl);
  orderUrl.searchParams.set('id', `eq.${orderId}`);
  orderUrl.searchParams.set('select', 'restaurant_id');
  const orderRes = await fetch(orderUrl, { headers });
  if (!orderRes.ok) return null;
  const orderRows = (await orderRes.json()) as Array<{ restaurant_id?: string }>;
  const restaurantId = orderRows[0]?.restaurant_id;
  if (!restaurantId) return null;

  const restUrl = new URL('/rest/v1/restaurants', baseUrl);
  restUrl.searchParams.set('user_id', `eq.${restaurantId}`);
  restUrl.searchParams.set('select', 'lat,lng');
  const restRes = await fetch(restUrl, { headers });
  if (!restRes.ok) return null;
  const restRows = (await restRes.json()) as Array<{ lat?: number; lng?: number }>;
  const coords = restRows[0];
  if (typeof coords?.lat !== 'number' || typeof coords?.lng !== 'number') {
    return null;
  }
  return { lat: coords.lat, lng: coords.lng };
}

async function fetchActiveOrdersForRider(
  riderId: string,
): Promise<Array<{ id: string; delivery: Coordinates | null }>> {
  const baseUrl = getSupabaseProjectUrl();
  const headers = new Headers({ apikey: getSupabaseSecretKey() });
  const url = new URL('/rest/v1/orders', baseUrl);
  url.searchParams.set('assigned_rider_id', `eq.${riderId}`);
  url.searchParams.set('status', 'in.(READY,PICKED_UP)');
  url.searchParams.set('select', 'id,delivery_lat,delivery_lng');

  const res = await fetch(url, { headers });
  if (!res.ok) return [];
  const rows = (await res.json()) as Array<{
    id?: string;
    delivery_lat?: number | null;
    delivery_lng?: number | null;
  }>;

  return rows
    .filter((row): row is { id: string; delivery_lat?: number | null; delivery_lng?: number | null } =>
      typeof row.id === 'string',
    )
    .map((row) => ({
      id: row.id,
      delivery:
        typeof row.delivery_lat === 'number' && typeof row.delivery_lng === 'number'
          ? { lat: row.delivery_lat, lng: row.delivery_lng }
          : null,
    }));
}

async function start(): Promise<void> {
  const trackingBroadcaster = createInMemoryTrackingBroadcaster();
  const deps: AppDependencies = { trackingBroadcaster };
  let closeResources: (() => Promise<void>) | undefined;

  if (isRedisConfigured()) {
    const { url } = getRedisConfig();
    const redisUrl = url.toString();

    const redisClient = createClient({ url: redisUrl });
    redisClient.on('error', (err) => {
      console.error('[api] Redis client error:', err.message);
    });
    await redisClient.connect();

    const locationStore = createRedisRiderLocationStore(
      redisClient as unknown as RiderRedisClient,
    );
    const offerRepository = createSupabaseOfferRepository();
    const bullQueue = new Queue(DISPATCH_QUEUE_NAME, {
      connection: { url: redisUrl },
    });
    const dispatchQueue = createBullMQDispatchQueue(bullQueue);

    deps.ridersService = createRidersService(locationStore);
    deps.offerRepository = offerRepository;
    deps.onOrderReady = (orderId) => {
      void (async () => {
        const location = await fetchOrderRestaurantLocation(orderId);
        if (!location) {
          console.error(`[dispatch] Could not find restaurant coordinates for order ${orderId}`);
          return;
        }
        await dispatchQueue.enqueueDispatchOrder(orderId, location);
      })().catch((err: unknown) => {
        console.error(`[dispatch] Failed to enqueue order ${orderId}:`, err);
      });
    };
    deps.onLocationPing = (riderId, location, timestamp) => {
      void (async () => {
        const activeOrders = await fetchActiveOrdersForRider(riderId);
        for (const order of activeOrders) {
          const eta = calculateEta(location, order.delivery);
          await trackingBroadcaster.publish({
            type: 'location',
            order_id: order.id,
            rider_id: riderId,
            location,
            timestamp,
          });
          await trackingBroadcaster.publish({
            type: 'eta',
            order_id: order.id,
            eta_minutes: eta.eta_minutes,
            distance_meters: eta.distance_meters,
            timestamp,
          });
        }
      })().catch((err: unknown) => {
        console.error(`[tracking] Failed to broadcast ping for rider ${riderId}:`, err);
      });
    };

    closeResources = async () => {
      await bullQueue.close();
      await redisClient.quit();
    };
    console.log(`[api] Redis GEO & BullMQ queue "${DISPATCH_QUEUE_NAME}" connected`);
  } else {
    console.warn('[api] REDIS_URL not configured — /api/riders routes disabled');
  }

  const app = createApp(deps);
  const server = app.listen(port, () => {
    console.log(`Tomato API listening on port ${port}`);
  });

  if (closeResources) {
    const shutdown = async (signal: string): Promise<void> => {
      console.log(`[api] Received ${signal}, shutting down...`);
      server.close();
      await closeResources?.();
      process.exit(0);
    };
    process.once('SIGINT', () => void shutdown('SIGINT'));
    process.once('SIGTERM', () => void shutdown('SIGTERM'));
  }
}

void start().catch((err: unknown) => {
  console.error('[api] Fatal startup error:', err);
  process.exit(1);
});
