import { randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getSupabaseConfig, getSupabaseSecretKey } from '../config/supabase.js';
import { ApiError } from '../errors/ApiError.js';
import validateRequest from '../middleware/validateRequest.js';

const evalActorsBodySchema = z
  .object({
    riders: z.number().int().min(0).max(200).default(0),
    restaurants: z.number().int().min(0).max(50).default(0),
    customers: z.number().int().min(0).max(100).default(0),
    near: z.object({
      lat: z.number().finite().min(-90).max(90),
      lng: z.number().finite().min(-180).max(180),
    }),
    rider_capacity: z.number().int().min(1).max(20).default(2),
  })
  .strict();

type Role = 'rider' | 'restaurant' | 'customer';

function jitter(base: number, delta = 0.005): number {
  return Number((base + (Math.random() - 0.5) * 2 * delta).toFixed(6));
}

async function createAuthActor(
  role: Role,
  supabaseUrl: URL,
  secretKey: string,
  publishKey: string,
): Promise<{ id: string; token: string }> {
  const email = `eval-${role}-${randomUUID()}@tomato.test`;
  const password = randomBytes(16).toString('hex');

  const createRes = await fetch(new URL('/auth/v1/admin/users', supabaseUrl), {
    method: 'POST',
    headers: {
      apikey: secretKey,
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
    }),
  });
  if (!createRes.ok) {
    throw new ApiError(502, 'EVAL_ACTOR_CREATE_FAILED', `Failed to create ${role} user`);
  }
  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new ApiError(502, 'EVAL_ACTOR_CREATE_FAILED', 'Supabase returned no user id');
  }

  // Update role in public.users (trigger inserts as 'customer' by default).
  if (role !== 'customer') {
    const roleUrl = new URL('/rest/v1/users', supabaseUrl);
    roleUrl.searchParams.set('id', `eq.${created.id}`);
    await fetch(roleUrl, {
      method: 'PATCH',
      headers: {
        apikey: secretKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role }),
    });
  }

  // Sign in to obtain a real Supabase JWT for the created actor.
  const tokenRes = await fetch(
    new URL('/auth/v1/token?grant_type=password', supabaseUrl),
    {
      method: 'POST',
      headers: {
        apikey: publishKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    },
  );
  if (!tokenRes.ok) {
    throw new ApiError(502, 'EVAL_TOKEN_FAILED', `Failed to issue token for ${role}`);
  }
  const tokenBody = (await tokenRes.json()) as { access_token?: string };
  if (!tokenBody.access_token) {
    throw new ApiError(502, 'EVAL_TOKEN_FAILED', 'Supabase returned no access_token');
  }

  return { id: created.id, token: tokenBody.access_token };
}

export function createEvalRouter(): Router {
  const router = Router();

  router.post(
    '/actors',
    validateRequest({ body: evalActorsBodySchema }),
    async (req, res, next): Promise<void> => {
      if (process.env.EVAL_HOOKS_ENABLED !== 'true') {
        next(new ApiError(404, 'NOT_FOUND', 'Eval hooks are disabled'));
        return;
      }

      const { supabaseProjectUrl, publishKey } = getSupabaseConfig();
      const secretKey = getSupabaseSecretKey();
      const body = req.body as z.infer<typeof evalActorsBodySchema>;
      const adminHeaders = {
        apikey: secretKey,
        'Content-Type': 'application/json',
      };

      const riders: Array<{ id: string; token: string; capacity: number }> = [];
      const restaurants: Array<{ id: string; token: string }> = [];
      const customers: Array<{ id: string; token: string }> = [];

      for (let i = 0; i < body.riders; i++) {
        const actor = await createAuthActor('rider', supabaseProjectUrl, secretKey, publishKey);
        await fetch(new URL('/rest/v1/riders', supabaseProjectUrl), {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            user_id: actor.id,
            capacity: body.rider_capacity,
            active_orders: 0,
            is_online: false,
          }),
        });
        riders.push({ id: actor.id, token: actor.token, capacity: body.rider_capacity });
      }

      for (let i = 0; i < body.restaurants; i++) {
        const actor = await createAuthActor('restaurant', supabaseProjectUrl, secretKey, publishKey);
        await fetch(new URL('/rest/v1/restaurants', supabaseProjectUrl), {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            user_id: actor.id,
            name: `Eval Restaurant ${i + 1}`,
            lat: jitter(body.near.lat),
            lng: jitter(body.near.lng),
          }),
        });
        restaurants.push({ id: actor.id, token: actor.token });
      }

      for (let i = 0; i < body.customers; i++) {
        const actor = await createAuthActor('customer', supabaseProjectUrl, secretKey, publishKey);
        await fetch(new URL('/rest/v1/customers', supabaseProjectUrl), {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            user_id: actor.id,
            default_address: `Eval Address ${i + 1}`,
            lat: jitter(body.near.lat),
            lng: jitter(body.near.lng),
          }),
        });
        customers.push({ id: actor.id, token: actor.token });
      }

      res.status(201).json({ riders, restaurants, customers });
    },
  );

  return router;
}
