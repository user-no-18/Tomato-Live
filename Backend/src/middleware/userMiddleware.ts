import type { RequestHandler } from 'express';
import { z } from 'zod';
import { USER_ROLES, type UserRole } from '../auth/user.js';
import { ApiError } from '../errors/ApiError.js';

const authUserSchema = z.object({ id: z.string().uuid() }).passthrough();
const profileRowsSchema = z.array(
  z.object({
    id: z.string().uuid(),
    role: z.enum(USER_ROLES),
  }),
);

const ROLE_LABELS: Record<UserRole, string> = {
  customer: 'customers',
  restaurant: 'restaurants',
  rider: 'riders',
  admin: 'admins',
};

function getSupabaseConfig(): { supabaseProjectUrl: URL; publishableKey: string } {
  let supabaseProjectUrl: URL;
  try {
    supabaseProjectUrl = new URL(process.env.SUPABASE_PROJECT_URL ?? '');
  } catch {
    throw new ApiError(
      500,
      'AUTH_CONFIGURATION_ERROR',
      'Supabase Auth is not configured',
    );
  }

  const publishableKey = process.env.SUPABASE_PUBLISH_KEY;
  if (!publishableKey) {
    throw new ApiError(
      500,
      'AUTH_CONFIGURATION_ERROR',
      'Supabase Auth is not configured',
    );
  }

  const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  if (
    supabaseProjectUrl.protocol !== 'https:' &&
    !localHosts.has(supabaseProjectUrl.hostname)
  ) {
    throw new ApiError(
      500,
      'AUTH_CONFIGURATION_ERROR',
      'Supabase Auth is not configured',
    );
  }

  return { supabaseProjectUrl, publishableKey };
}

function unauthorized(): ApiError {
  return new ApiError(401, 'UNAUTHENTICATED', 'A valid bearer token is required');
}

export const userMiddleware: RequestHandler = async (req, res, next): Promise<void> => {
  const token = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '')?.[1];
  if (!token) {
    next(unauthorized());
    return;
  }

  const { supabaseProjectUrl, publishableKey } = getSupabaseConfig();
  const headers = {
    apikey: publishableKey,
    Authorization: `Bearer ${token}`,
  };

  const authResponse = await fetch(
    new URL('/auth/v1/user', supabaseProjectUrl),
    { headers },
  );
  if (authResponse.status === 401 || authResponse.status === 403) {
    next(unauthorized());
    return;
  }
  if (!authResponse.ok) {
    next(new ApiError(503, 'AUTH_PROVIDER_UNAVAILABLE', 'Unable to verify user identity'));
    return;
  }

  const authUser = authUserSchema.safeParse(await authResponse.json());
  if (!authUser.success) {
    next(new ApiError(503, 'AUTH_PROVIDER_ERROR', 'Supabase returned an invalid user'));
    return;
  }

  const profileUrl = new URL('/rest/v1/users', supabaseProjectUrl);
  profileUrl.searchParams.set('id', `eq.${authUser.data.id}`);
  profileUrl.searchParams.set('select', 'id,role');

  const profileResponse = await fetch(profileUrl, { headers });
  if (!profileResponse.ok) {
    next(new ApiError(503, 'USER_ROLE_LOOKUP_FAILED', 'Unable to verify user role'));
    return;
  }

  const profiles = profileRowsSchema.safeParse(await profileResponse.json());
  if (!profiles.success) {
    next(new ApiError(503, 'USER_ROLE_LOOKUP_FAILED', 'Unable to verify user role'));
    return;
  }

  const profile = profiles.data[0];
  if (!profile) {
    next(new ApiError(403, 'FORBIDDEN', 'User role is not configured'));
    return;
  }
  if (profiles.data.length !== 1 || profile.id !== authUser.data.id) {
    next(new ApiError(503, 'USER_ROLE_LOOKUP_FAILED', 'Unable to verify user role'));
    return;
  }

  req.user = { id: authUser.data.id, role: profile.role };
  next();
};

export function requireRoles(...roles: UserRole[]): RequestHandler {
  if (roles.length === 0) {
    throw new TypeError('At least one role must be specified');
  }

  return (req, res, next): void => {
    if (!req.user) {
      next(unauthorized());
      return;
    }

    if (!roles.includes(req.user.role)) {
      const allowedRoles = roles.map((role) => ROLE_LABELS[role]).join(' or ');
      next(new ApiError(403, 'FORBIDDEN', `Only ${allowedRoles} can access this route`));
      return;
    }

    next();
  };
}

export default userMiddleware;
