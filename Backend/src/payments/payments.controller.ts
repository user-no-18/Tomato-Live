import type { RequestHandler } from 'express';
import { ApiError } from '../errors/ApiError.js';
import type { PaymentsService, PaymentServiceError } from './payments.service.js';

export interface PaymentsController {
  webhook: RequestHandler;
}

function toApiError(error: PaymentServiceError): ApiError {
  switch (error) {
    case 'ORDER_NOT_FOUND':
      return new ApiError(404, error, 'Order was not found');
    case 'PAYMENT_AMOUNT_MISMATCH':
      return new ApiError(409, error, 'Payment amount does not match the order total');
    case 'ORDER_NOT_PAYABLE':
      return new ApiError(409, error, 'Order cannot be marked as paid in its current state');
    case 'PAYMENT_EVENT_CONFLICT':
      return new ApiError(409, error, 'Payment event ID was reused with different data');
    case 'PAYMENT_STORE_UNAVAILABLE':
      return new ApiError(503, error, 'Unable to update payment status');
    case 'PAYMENT_STORE_INVALID_RESPONSE':
      return new ApiError(502, error, 'Payment service returned invalid data');
  }
}

export function createPaymentsController(service: PaymentsService): PaymentsController {
  return {
    webhook: async (req, res, next): Promise<void> => {
      const event = req.paymentWebhookEvent;
      if (!event) {
        next(new ApiError(400, 'INVALID_PAYMENT_EVENT', 'Payment webhook event is invalid'));
        return;
      }

      const result = await service.processEvent(event);
      if (!result.ok) {
        next(toApiError(result.error));
        return;
      }

      res.status(200).json({
        received: true,
        duplicate: result.duplicate,
        ...(result.ignored !== undefined ? { ignored: result.ignored } : {}),
        ...(result.autoCancelled !== undefined ? { auto_cancelled: result.autoCancelled } : {}),
      });
    },
  };
}
