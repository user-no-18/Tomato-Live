import type { OrderStatus } from '../orders/orderTransitions.js';
import type { PaymentStatus } from '../orders/orders.service.js';
import type {
  createSupportTools,
  DelayReason,
} from './support.tools.js';

export type SupportTools = ReturnType<typeof createSupportTools>;

export interface SupportAskResponse {
  order_id: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  delay_reason: DelayReason;
  eta_minutes: number | null;
  answer: string;
  tool_calls: string[];
}

export type SupportAskResult =
  | { ok: true; value: SupportAskResponse }
  | { ok: false; error: 'ORDER_NOT_FOUND' };

export interface SupportService {
  ask(orderId: string, question: string, accessToken: string): Promise<SupportAskResult>;
}

/**
 * Grounded order-support service that answers "where is my order?" and
 * "why is it late?" strictly from real tool outputs — never inventing a status.
 */
export function createSupportService(tools: SupportTools): SupportService {
  return {
    async ask(orderId, question, accessToken) {
      const toolCalls: string[] = [];

      const order = await tools.getOrderStatus(orderId, accessToken);
      toolCalls.push('get_order_status');
      if (!order) {
        return { ok: false, error: 'ORDER_NOT_FOUND' };
      }

      const dispatch = await tools.getOrderDispatchState(orderId);
      toolCalls.push('get_order_dispatch_state');

      const deliveryCoords =
        order.delivery_lat !== null && order.delivery_lng !== null
          ? { lat: order.delivery_lat, lng: order.delivery_lng }
          : null;

      let riderIsOnline: boolean | null = null;
      let etaMinutes: number | null = null;
      if (dispatch.assigned_rider_id) {
        const riderLive = await tools.getRiderLiveStatus(
          dispatch.assigned_rider_id,
          deliveryCoords,
        );
        toolCalls.push('get_rider_live_status');
        riderIsOnline = riderLive.is_online;
        etaMinutes = riderLive.eta_minutes;
      }

      const delay = tools.classifyDelayReason({
        status: order.status,
        payment_status: order.payment_status,
        created_at: order.created_at,
        assigned_rider_id: dispatch.assigned_rider_id,
        rider_is_online: riderIsOnline,
      });
      toolCalls.push('classify_delay_reason');

      const normalizedQuestion = question.toLowerCase();
      const askingWhyLate =
        normalizedQuestion.includes('late') ||
        normalizedQuestion.includes('delay') ||
        normalizedQuestion.includes('why');

      const etaText =
        etaMinutes !== null ? ` Estimated arrival: ${etaMinutes} minute(s).` : '';
      const offerText =
        order.status === 'READY' && !dispatch.assigned_rider_id && dispatch.active_offer_count > 0
          ? ` ${dispatch.active_offer_count} active rider offer(s) are currently pending.`
          : '';

      const answer = askingWhyLate
        ? `Order ${order.id} is currently ${order.status} (payment: ${order.payment_status}). Delay reason: ${delay.reason} — ${delay.explanation}${offerText}${etaText}`
        : `Order ${order.id} is currently ${order.status} (payment: ${order.payment_status}). ${delay.explanation}${offerText}${etaText}`;

      return {
        ok: true,
        value: {
          order_id: order.id,
          status: order.status,
          payment_status: order.payment_status,
          delay_reason: delay.reason,
          eta_minutes: etaMinutes,
          answer,
          tool_calls: toolCalls,
        },
      };
    },
  };
}
