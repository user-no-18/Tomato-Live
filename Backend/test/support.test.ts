import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyDelayReason } from '../src/support/support.tools.js';
import { createSupportService, type SupportTools } from '../src/support/support.service.js';

const ORDER_ID = 'aaaaaaaa-0000-4000-8000-000000000001';

test('classifyDelayReason handles all key operational states', () => {
  const now = 1_700_000_000_000;
  const old = new Date(now - 25 * 60_000).toISOString();
  const recent = new Date(now - 5 * 60_000).toISOString();

  assert.equal(
    classifyDelayReason({ status: 'PLACED', payment_status: 'PENDING', created_at: recent, assigned_rider_id: null, rider_is_online: null, nowMs: now }).reason,
    'PAYMENT_PENDING',
  );
  assert.equal(
    classifyDelayReason({ status: 'PLACED', payment_status: 'FAILED', created_at: recent, assigned_rider_id: null, rider_is_online: null, nowMs: now }).reason,
    'PAYMENT_FAILED',
  );
  assert.equal(
    classifyDelayReason({ status: 'ACCEPTED', payment_status: 'SUCCEEDED', created_at: old, assigned_rider_id: null, rider_is_online: null, nowMs: now }).reason,
    'PREP_DELAY',
  );
  assert.equal(
    classifyDelayReason({ status: 'READY', payment_status: 'SUCCEEDED', created_at: recent, assigned_rider_id: null, rider_is_online: null, nowMs: now }).reason,
    'WAITING_FOR_RIDER',
  );
  assert.equal(
    classifyDelayReason({ status: 'PICKED_UP', payment_status: 'SUCCEEDED', created_at: recent, assigned_rider_id: 'r1', rider_is_online: false, nowMs: now }).reason,
    'RIDER_OFFLINE',
  );
  assert.equal(
    classifyDelayReason({ status: 'PICKED_UP', payment_status: 'SUCCEEDED', created_at: recent, assigned_rider_id: 'r1', rider_is_online: true, nowMs: now }).reason,
    'RIDER_EN_ROUTE',
  );
  assert.equal(
    classifyDelayReason({ status: 'DELIVERED', payment_status: 'SUCCEEDED', created_at: recent, assigned_rider_id: 'r1', rider_is_online: true, nowMs: now }).reason,
    'DELIVERED',
  );
  assert.equal(
    classifyDelayReason({ status: 'CANCELLED', payment_status: 'FAILED', created_at: recent, assigned_rider_id: null, rider_is_online: null, nowMs: now }).reason,
    'ORDER_CANCELLED',
  );
});

test('support service answers strictly from real tool data and never invents missing orders', async () => {
  const tools: SupportTools = {
    async getOrderStatus(orderId) {
      if (orderId !== ORDER_ID) return null;
      return {
        id: ORDER_ID,
        status: 'READY',
        payment_status: 'SUCCEEDED',
        total: 400,
        restaurant_id: '20000000-0000-4000-8000-000000000001',
        delivery_address: '12 MG Road',
        delivery_lat: 12.9756,
        delivery_lng: 77.6066,
        created_at: new Date().toISOString(),
        items: [],
      };
    },
    async getOrderDispatchState() {
      return { assigned_rider_id: null, active_offer_count: 1 };
    },
    async getRiderLiveStatus() {
      return { rider_id: 'r1', is_online: true, location: null, eta_minutes: null, distance_meters: null };
    },
    classifyDelayReason,
  };

  const service = createSupportService(tools);

  const missing = await service.ask('bbbbbbbb-0000-4000-8000-000000000002', 'Where is my order?', 'tok');
  assert.deepEqual(missing, { ok: false, error: 'ORDER_NOT_FOUND' });

  const found = await service.ask(ORDER_ID, 'Why is it late?', 'tok');
  assert.equal(found.ok, true);
  if (found.ok) {
    assert.equal(found.value.status, 'READY');
    assert.equal(found.value.delay_reason, 'WAITING_FOR_RIDER');
    assert.match(found.value.answer, /READY/);
    assert.match(found.value.answer, /WAITING_FOR_RIDER/);
    assert.deepEqual(found.value.tool_calls, [
      'get_order_status',
      'get_order_dispatch_state',
      'classify_delay_reason',
    ]);
  }
});
