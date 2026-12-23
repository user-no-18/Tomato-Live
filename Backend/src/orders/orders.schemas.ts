import { z } from 'zod';
import { ORDER_STATUSES } from './orderTransitions.js';

export const createOrderBodySchema = z
  .object({
    restaurant_id: z.string().uuid(),
    items: z
      .array(
        z
          .object({
            menu_item_id: z.string().uuid(),
            quantity: z.number().int().min(1).max(100),
          })
          .strict(),
      )
      .min(1)
      .max(50)
      .superRefine((items, context) => {
        const itemIds = new Set<string>();
        for (const [index, item] of items.entries()) {
          if (itemIds.has(item.menu_item_id)) {
            context.addIssue({
              code: 'custom',
              path: [index, 'menu_item_id'],
              message: 'A menu item may only appear once',
            });
          }
          itemIds.add(item.menu_item_id);
        }
      }),
    delivery_address: z.string().trim().min(1).max(500),
    delivery_lat: z.number().min(-90).max(90).optional(),
    delivery_lng: z.number().min(-180).max(180).optional(),
  })
  .strict()
  .superRefine((body, context) => {
    if ((body.delivery_lat === undefined) !== (body.delivery_lng === undefined)) {
      context.addIssue({
        code: 'custom',
        path: ['delivery_lat'],
        message: 'Delivery latitude and longitude must be provided together',
      });
    }
  });

export const orderIdParamsSchema = z.object({ id: z.string().uuid() });
export const idempotencyKeySchema = z.string().trim().min(1).max(255);
export const transitionOrderBodySchema = z
  .object({
    status: z.enum(ORDER_STATUSES),
  })
  .strict();

export type CreateOrderRequest = z.infer<typeof createOrderBodySchema>;
export type OrderIdParams = z.infer<typeof orderIdParamsSchema>;
export type TransitionOrderRequest = z.infer<typeof transitionOrderBodySchema>;
