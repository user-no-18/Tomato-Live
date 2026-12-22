import type { AuthenticatedUser } from '../auth/user.js';
import type { PaymentWebhookEvent } from '../payments/payments.schemas.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      supabaseAccessToken?: string;
      idempotencyKey?: string;
      paymentWebhookEvent?: PaymentWebhookEvent;
    }
  }
}

export {};
