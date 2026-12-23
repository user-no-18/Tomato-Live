import type { OrderStatus } from '../orders/orderTransitions.js';
import type { Coordinates } from '../riders/riders.contracts.js';

/**
 * Contracts for the upcoming realtime order tracking phase (GET /api/orders/:id/track).
 * Subscribers receive typed SSE events scoped strictly to orders they are authorized to read.
 */

export type TrackingEvent =
  | {
      type: 'status';
      order_id: string;
      status: OrderStatus;
      timestamp: string;
    }
  | {
      type: 'location';
      order_id: string;
      rider_id: string;
      location: Coordinates;
      timestamp: string;
    }
  | {
      type: 'eta';
      order_id: string;
      /** Estimated minutes remaining; null when rider location is unavailable. */
      eta_minutes: number | null;
      distance_meters: number | null;
      timestamp: string;
    };

export interface TrackingBroadcaster {
  publish(event: TrackingEvent): Promise<void>;
  subscribe(
    orderId: string,
    onEvent: (event: TrackingEvent) => void,
  ): () => void;
}
