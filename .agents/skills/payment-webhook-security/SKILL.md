---
name: payment-webhook-security
description: Use when implementing payment webhook signature verification, payment-driven order acceptance, replay protection, or webhook idempotency.
---

# Payment webhook security

Treat webhook requests as untrusted until their signature and timestamp have been verified. Read the configured secret from the environment; never hardcode it or log it.

## Required behavior

- Verify `X-Signature` as `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>` against the exact raw request bytes.
- Reject malformed signatures, invalid MACs, and timestamps outside the repository's defined tolerance. Compare MACs in constant time.
- Verify the signature before parsing or acting on the payload. Do not normalize or re-serialize the body for signature calculation.
- Process `payment.succeeded` idempotently so retries and replays cannot accept or charge an order twice.
- Only accept an order after a valid successful payment event. A duplicate event must not cause another state transition or dispatch.
- Keep webhook processing and order state changes consistent under concurrent delivery.

## Workflow

1. Inspect middleware/body-parser behavior to ensure raw bytes are available at the webhook boundary.
2. Confirm secret configuration, timestamp tolerance, and event-id or deduplication strategy.
3. Verify and deduplicate before applying the order transition.
4. Return a clear non-success response for invalid or unverifiable events, without mutating order state.
5. Test valid signatures, altered bodies, wrong secrets, malformed timestamps, stale events, and duplicate concurrent delivery.
