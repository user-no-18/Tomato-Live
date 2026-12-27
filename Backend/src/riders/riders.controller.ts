import type { RequestHandler } from 'express';
import { ApiError } from '../errors/ApiError.js';
import type { SupabaseOfferRepository } from '../dispatch/dispatch.repository.js';
import type { Coordinates } from './riders.contracts.js';
import type { RiderLocationRequest } from './riders.schemas.js';
import type { RidersService } from './riders.service.js';

export type RiderLocationHook = (
  riderId: string,
  coordinates: Coordinates,
  timestamp: string,
) => void;

export interface RidersController {
  updateLocation: RequestHandler;
  getOffers: RequestHandler;
  acceptOffer: RequestHandler;
}

export function createRidersController(
  service: RidersService,
  offers?: SupabaseOfferRepository,
  onLocationPing?: RiderLocationHook,
): RidersController {
  const updateLocation: RequestHandler = async (req, res, next): Promise<void> => {
    const user = req.user;
    const riderId = typeof req.params.id === 'string' ? req.params.id : undefined;

    if (!user) {
      next(new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required'));
      return;
    }
    if (!riderId) {
      next(new ApiError(400, 'VALIDATION_ERROR', 'Rider ID must be a UUID'));
      return;
    }

    // Riders can only update their own location; admin is allowed for testing/ops.
    if (user.role !== 'admin' && user.id !== riderId) {
      next(new ApiError(403, 'FORBIDDEN', 'You can only update your own location'));
      return;
    }

    const input: RiderLocationRequest = req.body;
    const result = await service.recordLocationPing(riderId, input);
    if (onLocationPing) {
      // Fire-and-forget so 5s location pings return immediately without waiting on SSE fanout.
      onLocationPing(riderId, { lat: result.lat, lng: result.lng }, result.recorded_at);
    }
    res.status(200).json(result);
  };

  const getOffers: RequestHandler = async (req, res, next): Promise<void> => {
    const user = req.user;
    const riderId = typeof req.params.id === 'string' ? req.params.id : undefined;
    if (!user || !riderId) {
      next(new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required'));
      return;
    }
    if (user.role !== 'admin' && user.id !== riderId) {
      next(new ApiError(403, 'FORBIDDEN', 'You can only view your own offers'));
      return;
    }
    if (!offers) {
      next(new ApiError(503, 'OFFERS_UNAVAILABLE', 'Offer repository is not configured'));
      return;
    }

    const activeOffers = await offers.getActiveOffersForRider(riderId);
    res.status(200).json({ offers: activeOffers });
  };

  const acceptOffer: RequestHandler = async (req, res, next): Promise<void> => {
    const user = req.user;
    const riderId = typeof req.params.id === 'string' ? req.params.id : undefined;
    const offerId = typeof req.params.offerId === 'string' ? req.params.offerId : undefined;
    if (!user || !riderId || !offerId) {
      next(new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required'));
      return;
    }
    if (user.role !== 'admin' && user.id !== riderId) {
      next(new ApiError(403, 'FORBIDDEN', 'You can only accept your own offers'));
      return;
    }
    if (!offers) {
      next(new ApiError(503, 'OFFERS_UNAVAILABLE', 'Offer repository is not configured'));
      return;
    }

    const result = await offers.acceptOffer(riderId, offerId);
    if ('error' in result) {
      const status = result.error === 'OFFER_NOT_FOUND' ? 404 : 409;
      next(new ApiError(status, result.error, `Offer cannot be accepted: ${result.error}`));
      return;
    }

    res.status(200).json(result);
  };

  return { updateLocation, getOffers, acceptOffer };
}
