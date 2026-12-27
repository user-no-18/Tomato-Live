import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../errors/ApiError.js';
import { userMiddleware } from '../middleware/userMiddleware.js';
import validateRequest from '../middleware/validateRequest.js';
import type { SupportService } from './support.service.js';

export const supportAskBodySchema = z
  .object({
    order_id: z.string().uuid(),
    question: z.string().trim().min(1).max(500),
  })
  .strict();

export function createSupportRouter(service: SupportService): Router {
  const router = Router();

  router.post(
    '/ask',
    userMiddleware,
    validateRequest({ body: supportAskBodySchema }),
    async (req, res, next): Promise<void> => {
      const accessToken = req.supabaseAccessToken;
      if (!accessToken) {
        next(new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required'));
        return;
      }

      const body = req.body as z.infer<typeof supportAskBodySchema>;
      const result = await service.ask(body.order_id, body.question, accessToken);
      if (!result.ok) {
        next(new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found'));
        return;
      }

      res.status(200).json(result.value);
    },
  );

  return router;
}
