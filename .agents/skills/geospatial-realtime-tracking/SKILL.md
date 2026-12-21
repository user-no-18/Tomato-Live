---
name: geospatial-realtime-tracking
description: Use when implementing rider location ingestion, nearby-rider lookup, stale-rider handling, live order tracking, or ETA updates.
---

# Geospatial and realtime tracking

Use the project's selected geospatial store and realtime transport. Keep location writes, dispatch queries, and customer subscriptions behind clear module boundaries.

## Required behavior

- Accept rider location pings at the expected five-second cadence and validate coordinates and rider identity.
- Support efficient nearby-rider queries for dispatch; avoid scanning every rider for each order.
- Treat a rider with no location update for 60 seconds as offline and exclude them from new dispatches.
- Publish location and order-status updates only to authorized subscribers for the relevant order.
- Provide customer tracking using the documented SSE endpoint or WebSocket channel. Document the chosen connection and event payloads in the README.
- Return an ETA derived from current location and route/distance data available to the system; refresh it as tracking data changes and avoid presenting missing data as a precise estimate.

## Workflow

1. Inspect the location data model, update frequency, retention, proximity query, and event publishing path.
2. Check stale-location semantics at the boundary (including exactly 60 seconds) and ensure offline riders are not dispatched.
3. Keep high-frequency writes efficient and isolate historical storage from the hot path if history is required.
4. Verify reconnect behavior, authorization, event ordering, and behavior when a rider's location is temporarily unavailable.
5. Test proximity selection, stale riders, subscriber isolation, and ETA updates using the project's existing test tools.
