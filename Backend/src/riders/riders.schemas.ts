import { z } from 'zod';

export const riderIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const riderOfferParamsSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
});

export const riderLocationBodySchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  })
  .strict();

export type RiderLocationRequest = z.infer<typeof riderLocationBodySchema>;
