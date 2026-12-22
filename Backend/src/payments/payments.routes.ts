import express from 'express';
import { Router } from 'express';
import type { PaymentsController } from './payments.controller.js';
import {
  parsePaymentWebhookEvent,
  verifyPaymentSignature,
} from './payments.webhook.middleware.js';

export function createPaymentsRouter(controller: PaymentsController): Router {
  const router = Router();

  router.post(
    '/webhook',
    express.raw({ type: 'application/json', limit: '64kb' }),
    verifyPaymentSignature,
    parsePaymentWebhookEvent,
    controller.webhook,
  );

  return router;
}
