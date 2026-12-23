/**
 * Contracts for the upcoming rider location streaming & dispatch phase.
 * Keeping these interfaces isolated prevents HTTP handlers and dispatch
 * workers from coupling directly to Redis GEO or PostGIS details.
 */

/** Riders silent for at least 60 seconds are treated as offline for dispatch. */
export const RIDER_STALE_AFTER_SECONDS = 60;

/** Expected cadence of POST /api/riders/:id/location pings. */
export const RIDER_PING_INTERVAL_SECONDS = 5;

/** Default acceptance window for a rider offer before re-dispatching. */
export const RIDER_OFFER_TIMEOUT_SECONDS = 30;

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface RiderLocationPing extends Coordinates {
  riderId: string;
  /** Unix epoch milliseconds recorded by the server when the ping is ingested. */
  recordedAtMs: number;
}

export interface NearbyRider {
  riderId: string;
  distanceMeters: number;
  coordinates: Coordinates;
  lastPingAtMs: number;
}

export interface RiderOfferSummary {
  offer_id: string;
  order_id: string;
}

export interface RiderLocationStore {
  recordPing(ping: RiderLocationPing): Promise<void>;
  getLatestLocation(riderId: string): Promise<RiderLocationPing | null>;
  findNearbyOnlineRiders(
    origin: Coordinates,
    radiusMeters: number,
    nowMs: number,
    limit: number,
  ): Promise<NearbyRider[]>;
  isRiderOnline(riderId: string, nowMs: number): Promise<boolean>;
}
