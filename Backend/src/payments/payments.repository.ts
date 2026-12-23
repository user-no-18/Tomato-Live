import { z } from 'zod';
import { getSupabaseProjectUrl, getSupabaseSecretKey } from '../config/supabase.js';
import type {
  PaymentRepositoryResult,
  PaymentsRepository,
} from './payments.service.js';
import type { PaymentWebhookEvent } from './payments.schemas.js';

const rpcResultSchema = z.union([
  z.object({
    processed: z.literal(true),
    duplicate: z.boolean(),
    ignored: z.boolean().optional(),
    auto_cancelled: z.boolean().optional(),
    payment_status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED']),
  }),
  z.object({
    error: z.enum([
      'ORDER_NOT_FOUND',
      'PAYMENT_AMOUNT_MISMATCH',
      'ORDER_NOT_PAYABLE',
      'PAYMENT_EVENT_CONFLICT',
    ]),
  }),
]);

type FetchPayment = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const dynamicFetch: FetchPayment = (input, init) => globalThis.fetch(input, init);

function failure(error: 'PAYMENT_STORE_UNAVAILABLE' | 'PAYMENT_STORE_INVALID_RESPONSE'): PaymentRepositoryResult {
  return { ok: false, error };
}

export function createPaymentsRepository(
  fetchPayment: FetchPayment = dynamicFetch,
): PaymentsRepository {
  return {
    async processEvent(event: PaymentWebhookEvent): Promise<PaymentRepositoryResult> {
      const supabaseProjectUrl = getSupabaseProjectUrl();
      const secretKey = getSupabaseSecretKey();
      const headers = new Headers({
        apikey: secretKey,
        'Content-Type': 'application/json',
      });

      const rpcName =
        event.type === 'payment.failed'
          ? 'process_mock_payment_failed'
          : 'process_mock_payment_succeeded';

      let response: Response;
      try {
        response = await fetchPayment(
          new URL(`/rest/v1/rpc/${rpcName}`, supabaseProjectUrl),
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              p_event_id: event.id,
              p_order_id: event.data.order_id,
              p_amount: event.data.amount,
            }),
          },
        );
      } catch (error) {
        if (error instanceof TypeError) {
          return failure('PAYMENT_STORE_UNAVAILABLE');
        }
        throw error;
      }

      if (!response.ok) {
        return failure('PAYMENT_STORE_UNAVAILABLE');
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        if (error instanceof SyntaxError) {
          return failure('PAYMENT_STORE_INVALID_RESPONSE');
        }
        throw error;
      }

      const parsed = rpcResultSchema.safeParse(payload);
      if (!parsed.success) {
        return failure('PAYMENT_STORE_INVALID_RESPONSE');
      }
      if ('error' in parsed.data) {
        return { ok: false, error: parsed.data.error };
      }

      return {
        ok: true,
        duplicate: parsed.data.duplicate,
        ...(parsed.data.ignored !== undefined ? { ignored: parsed.data.ignored } : {}),
        ...(parsed.data.auto_cancelled !== undefined
          ? { autoCancelled: parsed.data.auto_cancelled }
          : {}),
      };
    },
  };
}
