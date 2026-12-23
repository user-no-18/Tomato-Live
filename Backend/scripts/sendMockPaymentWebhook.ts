import { createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { paymentWebhookEventSchema } from '../src/payments/payments.schemas.js';

const argsSchema = z.tuple([
  z.string().uuid(),
  z.string().regex(/^\d+(?:\.\d{1,2})?$/),
  z.string().min(1).max(255).optional(),
  z.enum(['payment.succeeded', 'payment.failed']).optional(),
]);

const args = argsSchema.safeParse(process.argv.slice(2));
if (!args.success) {
  throw new Error(
    'Usage: npm run mock:payment -- <order-id> <amount> [event-id] [payment.succeeded|payment.failed]',
  );
}

const [orderId, amountText, suppliedEventId, eventType] = args.data;
const amount = Number(amountText);
const event = paymentWebhookEventSchema.parse({
  id: suppliedEventId ?? randomUUID(),
  type: eventType ?? 'payment.succeeded',
  data: { order_id: orderId, amount },
});

const secret = process.env.PAYMENT_WEBHOOK_SECRET;
if (!secret) {
  throw new Error('PAYMENT_WEBHOOK_SECRET must be configured in the environment');
}

const timestamp = Math.floor(Date.now() / 1000);
const rawBody = Buffer.from(JSON.stringify(event));
const digest = createHmac('sha256', secret)
  .update(`${timestamp}.`)
  .update(rawBody)
  .digest('hex');
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

const response = await fetch(`http://127.0.0.1:${port}/api/payments/webhook`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Signature': `t=${timestamp},v1=${digest}`,
  },
  body: rawBody,
});
const responseBody = await response.text();

if (!response.ok) {
  throw new Error(`Mock webhook rejected (${response.status}): ${responseBody}`);
}

console.log(responseBody);
