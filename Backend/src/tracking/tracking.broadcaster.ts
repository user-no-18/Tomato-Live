import type { TrackingBroadcaster, TrackingEvent } from './tracking.contracts.js';

export interface InMemoryTrackingBroadcaster extends TrackingBroadcaster {
  /** Number of order IDs that currently have at least one active subscriber. */
  activeOrderCount(): number;
}

/**
 * In-process Pub/Sub broadcaster scoped by order_id.
 * Safe to swap for a Redis Pub/Sub implementation later without changing routes.
 */
export function createInMemoryTrackingBroadcaster(): InMemoryTrackingBroadcaster {
  const channels = new Map<string, Set<(event: TrackingEvent) => void>>();

  return {
    async publish(event: TrackingEvent): Promise<void> {
      const listeners = channels.get(event.order_id);
      if (!listeners || listeners.size === 0) {
        return;
      }

      for (const listener of listeners) {
        listener(event);
      }
    },

    subscribe(orderId: string, onEvent: (event: TrackingEvent) => void): () => void {
      let listeners = channels.get(orderId);
      if (!listeners) {
        listeners = new Set();
        channels.set(orderId, listeners);
      }
      listeners.add(onEvent);

      return () => {
        const current = channels.get(orderId);
        if (!current) {
          return;
        }
        current.delete(onEvent);
        // Delete empty channel sets so memory returns to zero after disconnects.
        if (current.size === 0) {
          channels.delete(orderId);
        }
      };
    },

    activeOrderCount(): number {
      return channels.size;
    },
  };
}
