import { z } from 'zod';

export const paymentWebhookEventSchema = z
  .object({
    id: z.string().min(1).max(255).refine((value) => value.trim().length > 0),
    type: z.enum(['payment.succeeded', 'payment.failed']),
    data: z
      .object({
        order_id: z.string().uuid(),
        amount: z.number().finite().nonnegative(),
      })
      .strict(),
  })
  .strict();

export type PaymentWebhookEvent = z.infer<typeof paymentWebhookEventSchema>;
