import type { Coordinates } from '../riders/riders.contracts.js';

const EARTH_RADIUS_METERS = 6_371_000;
const DEFAULT_CITY_SPEED_KMH = 25;

export interface EtaEstimate {
  distance_meters: number | null;
  eta_minutes: number | null;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineDistanceMeters(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);

  const a =
    sinLat * sinLat +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      sinLng *
      sinLng;

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, a)));
}

/**
 * Estimates remaining distance and arrival minutes using Haversine distance
 * and a conservative average city speed. Returns nulls when either coordinate
 * is missing so clients never receive a fabricated ETA.
 */
export function calculateEta(
  from: Coordinates | null | undefined,
  to: Coordinates | null | undefined,
  speedKmh = DEFAULT_CITY_SPEED_KMH,
): EtaEstimate {
  if (!from || !to || speedKmh <= 0) {
    return { distance_meters: null, eta_minutes: null };
  }

  const distanceMeters = Math.round(haversineDistanceMeters(from, to));
  const metersPerMinute = (speedKmh * 1000) / 60;
  const etaMinutes = Math.max(0, Math.ceil(distanceMeters / metersPerMinute));

  return {
    distance_meters: distanceMeters,
    eta_minutes: etaMinutes,
  };
}
