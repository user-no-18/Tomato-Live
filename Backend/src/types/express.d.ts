import type { AuthenticatedUser } from '../auth/user.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      supabaseAccessToken?: string;
      idempotencyKey?: string;
    }
  }
}

export {};
