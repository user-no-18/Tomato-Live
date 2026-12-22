import { createHmac, timingSafeEqual } from 'node:crypto';

export const PAYMENT_SIGNATURE_TOLERANCE_SECONDS = 300;

export function verifyPaymentWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
  nowUnixSeconds: number,
): boolean {
  if (!signatureHeader || !secret || !Number.isSafeInteger(nowUnixSeconds)) {
    return false;
  }

  const match = /^t=(\d+),v1=([0-9a-f]{64})$/i.exec(signatureHeader);
  if (!match || !match[1] || !match[2]) {
    return false;
  }

  const timestamp = Number(match[1]);
  if (
    !Number.isSafeInteger(timestamp) ||
    Math.abs(nowUnixSeconds - timestamp) > PAYMENT_SIGNATURE_TOLERANCE_SECONDS
  ) {
    return false;
  }

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();
  const received = Buffer.from(match[2], 'hex');

  return received.length === expected.length && timingSafeEqual(received, expected);
}
