import type {
  Coordinates,
  NearbyRider,
  RiderLocationStore,
} from './riders.contracts.js';

export interface RidersService {
  recordLocationPing(
    riderId: string,
    coordinates: Coordinates,
    nowMs?: number,
  ): Promise<{ rider_id: string; lat: number; lng: number; recorded_at: string }>;
  findNearbyOnlineRiders(
    origin: Coordinates,
    radiusMeters: number,
    limit: number,
    nowMs?: number,
  ): Promise<NearbyRider[]>;
  isRiderOnline(riderId: string, nowMs?: number): Promise<boolean>;
}

export function createRidersService(locationStore: RiderLocationStore): RidersService {
  return {
    async recordLocationPing(riderId, coordinates, nowMs = Date.now()) {
      await locationStore.recordPing({
        riderId,
        lat: coordinates.lat,
        lng: coordinates.lng,
        recordedAtMs: nowMs,
      });

      return {
        rider_id: riderId,
        lat: coordinates.lat,
        lng: coordinates.lng,
        recorded_at: new Date(nowMs).toISOString(),
      };
    },

    findNearbyOnlineRiders(origin, radiusMeters, limit, nowMs = Date.now()) {
      return locationStore.findNearbyOnlineRiders(origin, radiusMeters, nowMs, limit);
    },

    isRiderOnline(riderId, nowMs = Date.now()) {
      return locationStore.isRiderOnline(riderId, nowMs);
    },
  };
}
