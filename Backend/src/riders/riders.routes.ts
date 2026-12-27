import { Router } from 'express';
import { requireRoles, userMiddleware } from '../middleware/userMiddleware.js';
import validateRequest from '../middleware/validateRequest.js';
import type { RidersController } from './riders.controller.js';
import {
  riderIdParamsSchema,
  riderLocationBodySchema,
  riderOfferParamsSchema,
} from './riders.schemas.js';

export function createRidersRouter(controller: RidersController): Router {
  const router = Router();

  router.post(
    '/:id/location',
    userMiddleware,
    requireRoles('rider', 'admin'),
    validateRequest({ params: riderIdParamsSchema, body: riderLocationBodySchema }),
    controller.updateLocation,
  );

  router.get(
    '/:id/offers',
    userMiddleware,
    requireRoles('rider', 'admin'),
    validateRequest({ params: riderIdParamsSchema }),
    controller.getOffers,
  );

  router.post(
    '/:id/offers/:offerId/accept',
    userMiddleware,
    requireRoles('rider', 'admin'),
    validateRequest({ params: riderOfferParamsSchema }),
    controller.acceptOffer,
  );

  return router;
}
