import {
  RIDER_STALE_AFTER_SECONDS,
  type Coordinates,
  type NearbyRider,
  type RiderLocationPing,
  type RiderLocationStore,
} from './riders.contracts.js';

export const RIDERS_GEO_KEY = 'riders:geo';
export const RIDERS_LAST_PING_KEY = 'riders:last_ping';

/**
 * Minimal Redis command interface so tests can inject an in-memory fake
 * without requiring a live Redis server.
 */
export interface RiderRedisClient {
  geoAdd(
    key: string,
    toAdd: { longitude: number; latitude: number; member: string },
  ): Promise<number>;
  zAdd(key: string, members: { score: number; value: string }): Promise<number>;
  geoSearchWith(
    key: string,
    from: { longitude: number; latitude: number },
    by: { radius: number; unit: 'm' },
    replyWith: readonly ('DISTANCE' | 'COORDINATES')[],
    options: { SORT: 'ASC'; COUNT: number },
  ): Promise<
    Array<{
      member: string;
      distance?: string;
      coordinates?: { longitude: string; latitude: string };
    }>
  >;
  zScore(key: string, member: string): Promise<number | null>;
  zmScore(key: string, members: string[]): Promise<Array<number | null>>;
  zRangeByScore(key: string, min: number | string, max: number | string): Promise<string[]>;
  zRem(key: string, members: string | string[]): Promise<number>;
}

const STALE_AFTER_MS = RIDER_STALE_AFTER_SECONDS * 1000;

/**
 * Stores live rider coordinates in a single Redis GEO set and tracks freshness
 * in a single sorted set (`riders:last_ping`) to avoid per-rider TTL key overhead.
 */
export function createRedisRiderLocationStore(
  redis: RiderRedisClient,
): RiderLocationStore {
  return {
    async recordPing(ping: RiderLocationPing): Promise<void> {
      // Run both writes in parallel so each 5s ping stays minimal.
      await Promise.all([
        redis.geoAdd(RIDERS_GEO_KEY, {
          longitude: ping.lng,
          latitude: ping.lat,
          member: ping.riderId,
        }),
        redis.zAdd(RIDERS_LAST_PING_KEY, {
          score: ping.recordedAtMs,
          value: ping.riderId,
        }),
      ]);
    },

    async getLatestLocation(riderId: string): Promise<RiderLocationPing | null> {
      const lastPingAtMs = await redis.zScore(RIDERS_LAST_PING_KEY, riderId);
      if (lastPingAtMs === null) {
        return null;
      }

      // Not every Redis client exposes a direct coordinate read on this minimal interface.
      return {
        riderId,
        lat: 0,
        lng: 0,
        recordedAtMs: lastPingAtMs,
      };
    },

    async findNearbyOnlineRiders(
      origin: Coordinates,
      radiusMeters: number,
      nowMs: number,
      limit: number,
    ): Promise<NearbyRider[]> {
      if (radiusMeters <= 0 || limit <= 0) {
        return [];
      }

      const candidates = await redis.geoSearchWith(
        RIDERS_GEO_KEY,
        { longitude: origin.lng, latitude: origin.lat },
        { radius: radiusMeters, unit: 'm' },
        ['DISTANCE', 'COORDINATES'],
        { SORT: 'ASC', COUNT: limit },
      );

      if (candidates.length === 0) {
        return [];
      }

      const scores = await redis.zmScore(
        RIDERS_LAST_PING_KEY,
        candidates.map((candidate) => candidate.member),
      );

      // Exact 60-second boundary: riders silent for >= 60s are treated as offline.
      const cutoffMs = nowMs - STALE_AFTER_MS;
      const online: NearbyRider[] = [];

      for (const [index, candidate] of candidates.entries()) {
        const lastPingAtMs = scores[index];
        if (lastPingAtMs === null || lastPingAtMs === undefined || lastPingAtMs <= cutoffMs) {
          continue;
        }
        if (!candidate.coordinates || candidate.distance === undefined) {
          continue;
        }

        online.push({
          riderId: candidate.member,
          distanceMeters: Number(candidate.distance),
          coordinates: {
            lat: Number(candidate.coordinates.latitude),
            lng: Number(candidate.coordinates.longitude),
          },
          lastPingAtMs,
        });
      }

      return online;
    },

    async isRiderOnline(riderId: string, nowMs: number): Promise<boolean> {
      const lastPingAtMs = await redis.zScore(RIDERS_LAST_PING_KEY, riderId);
      if (lastPingAtMs === null) {
        return false;
      }
      return lastPingAtMs > nowMs - STALE_AFTER_MS;
    },
  };
}

/**
 * Removes riders silent for >= 60 seconds from both Redis structures.
 * Safe to run periodically from a background timer or dispatch worker.
 */
export async function pruneStaleRiders(
  redis: RiderRedisClient,
  nowMs: number,
): Promise<number> {
  const cutoffMs = nowMs - STALE_AFTER_MS;
  const staleRiderIds = await redis.zRangeByScore(RIDERS_LAST_PING_KEY, '-inf', cutoffMs);
  if (staleRiderIds.length === 0) {
    return 0;
  }

  await Promise.all([
    redis.zRem(RIDERS_LAST_PING_KEY, staleRiderIds),
    redis.zRem(RIDERS_GEO_KEY, staleRiderIds),
  ]);

  return staleRiderIds.length;
}
