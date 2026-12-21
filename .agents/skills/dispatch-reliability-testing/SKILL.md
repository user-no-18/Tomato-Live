---
name: dispatch-reliability-testing
description: Use when adding or validating integration tests, race tests, load simulation, or evaluation hooks for the delivery backend.
---

# Dispatch reliability testing

Tests should verify externally observable contracts and race-safety, not merely mirror implementation details. Use the repository's existing test runner and infrastructure wherever practical.

## Required coverage

- Preserve the evaluation hook contract exactly: `POST /api/eval/actors` accepts the documented actor counts, `near` coordinates, and rider capacity, and returns the documented rider, restaurant, and customer fields. It must remain environment-gated.
- Verify the required API paths, headers, response fields, and documented tracking transport against the problem statement.
- Exercise dispatch races: one order competing for riders, multiple orders competing for a capacity-limited rider, simultaneous offer acceptance, and late acceptance after timeout.
- Verify idempotent order creation and webhook processing under retries.
- Cover location freshness/offline behavior, authorization boundaries, and real-time event delivery.
- For the simulator, use the stated scale target (100 riders and 300 orders within two minutes) and assert zero double assignments and no capacity violations.

## Workflow

1. Read current tests and identify the smallest existing test layer that can exercise the behavior.
2. Use deterministic clocks or controlled queue processing for timeout and retry cases when supported.
3. Assert persisted state and externally visible responses/events, not private helper call counts.
4. Keep test data isolated and clean up resources; do not use production credentials or services.
5. Run the narrow relevant test command, then escalate only if failures indicate broader regressions.
