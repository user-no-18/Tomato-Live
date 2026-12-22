import type { PaymentWebhookEvent } from './payments.schemas.js';

export type PaymentRepositoryError =
  | 'ORDER_NOT_FOUND'
  | 'PAYMENT_AMOUNT_MISMATCH'
  | 'ORDER_NOT_PAYABLE'
  | 'PAYMENT_EVENT_CONFLICT'
  | 'PAYMENT_STORE_UNAVAILABLE'
  | 'PAYMENT_STORE_INVALID_RESPONSE';

export type PaymentRepositoryResult =
  | { ok: true; duplicate: boolean }
  | { ok: false; error: PaymentRepositoryError };

export interface PaymentsRepository {
  processSucceededEvent(event: PaymentWebhookEvent): Promise<PaymentRepositoryResult>;
}

export type PaymentServiceError = PaymentRepositoryError;

export type ProcessPaymentEventResult =
  | { ok: true; duplicate: boolean }
  | { ok: false; error: PaymentServiceError };

export interface PaymentsService {
  processSucceededEvent(event: PaymentWebhookEvent): Promise<ProcessPaymentEventResult>;
}

export function createPaymentsService(repository: PaymentsRepository): PaymentsService {
  return {
    async processSucceededEvent(event) {
      return repository.processSucceededEvent(event);
    },
  };
}
