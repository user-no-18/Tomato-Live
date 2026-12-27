import { createHmac, randomUUID } from 'node:crypto';

/**
 * G2 Load Simulator for Tomato Live.
 *
 * Usage:
 *   npm run simulate -- <base-url> [riders=100] [orders=200]
 *
 * Example:
 *   npm run simulate -- https://tomato-live-production-11852347.up.railway.app 100 200
 */

const BASE_URL = (process.argv[2] ?? process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const RIDER_COUNT = Number(process.argv[3] ?? process.env.SIM_RIDERS ?? 100);
const ORDER_COUNT = Number(process.argv[4] ?? process.env.SIM_ORDERS ?? 200);
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';

// Seeded restaurant & menu item from supabase/seed.sql
const SEEDED_RESTAURANT_ID = '20000000-0000-4000-8000-000000000001';
const SEEDED_MENU_ITEM_ID = '50000000-0000-4000-8000-000000000001'; // Paneer Butter Masala (280.00)

const CENTER = { lat: 12.9716, lng: 77.5946 };

interface Actor {
  id: string;
  token: string;
  capacity?: number;
}

function jitter(base: number, delta = 0.01): number {
  return Number((base + (Math.random() - 0.5) * 2 * delta).toFixed(6));
}

function signWebhook(rawBody: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', WEBHOOK_SECRET)
    .update(`${ts}.${rawBody}`)
    .digest('hex');
  return `t=${ts},v1=${v1}`;
}

async function postJson(path: string, body: unknown, token?: string, extraHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, ok: res.ok, body: json };
  } catch (err) {
    return {
      status: 0,
      ok: false,
      body: err instanceof Error ? err.message : String(err),
    };
  }
}

async function getJson(path: string, token: string) {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, body: json };
  } catch (err) {
    return {
      status: 0,
      ok: false,
      body: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T, idx: number) => Promise<void>) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await fn(items[idx] as T, idx);
    }
  });
  await Promise.all(workers);
}

async function main() {
  console.log(`[sim] Target: ${BASE_URL}`);
  console.log(`[sim] Riders: ${RIDER_COUNT} | Orders: ${ORDER_COUNT}`);

  // 1. Provision actors via POST /api/eval/actors
  const actorsRes = await postJson('/api/eval/actors', {
    riders: RIDER_COUNT,
    restaurants: 0,
    customers: Math.min(10, Math.max(1, Math.ceil(ORDER_COUNT / 20))),
    near: CENTER,
    rider_capacity: 2,
  });
  if (!actorsRes.ok) {
    throw new Error(`Failed to create eval actors (${actorsRes.status}): ${JSON.stringify(actorsRes.body)}`);
  }

  const { riders, customers } = actorsRes.body as {
    riders: Actor[];
    customers: Actor[];
  };
  console.log(`[sim] Created ${riders.length} riders and ${customers.length} customers`);

  const stats = {
    pingsOk: 0,
    pingsFailed: 0,
    ordersCreated: 0,
    ordersReplayed: 0,
    ordersFailed: 0,
    paymentsOk: 0,
    paymentsFailed: 0,
    offersAccepted: 0,
    doubleAssignments: 0,
  };

  const assignedOrders = new Map<string, string>(); // order_id -> rider_id

  // 2. Ping all riders into Redis GEO (simulates initial online wave)
  const riderCoords = riders.map((r) => ({
    rider: r,
    lat: jitter(CENTER.lat, 0.015),
    lng: jitter(CENTER.lng, 0.015),
  }));

  let loggedPingError = false;
  await runPool(riderCoords, 5, async (rc) => {
    const res = await postJson(`/api/riders/${rc.rider.id}/location`, { lat: rc.lat, lng: rc.lng }, rc.rider.token);
    if (res.ok) stats.pingsOk++;
    else {
      stats.pingsFailed++;
      if (!loggedPingError) {
        loggedPingError = true;
        console.log(`[sim] Sample ping error (${res.status}): ${JSON.stringify(res.body)}`);
      }
    }
  });
  console.log(`[sim] Initial rider pings: ${stats.pingsOk} ok, ${stats.pingsFailed} failed`);

  // Keep riders moving every 5 seconds while orders run
  const pingTimer = setInterval(() => {
    void runPool(riderCoords, 5, async (rc) => {
      rc.lat = jitter(rc.lat, 0.0005);
      rc.lng = jitter(rc.lng, 0.0005);
      const res = await postJson(`/api/riders/${rc.rider.id}/location`, { lat: rc.lat, lng: rc.lng }, rc.rider.token);
      if (res.ok) stats.pingsOk++;
      else stats.pingsFailed++;
    });
  }, 5_000);

  // 3. Create orders + pay them via signed mock webhook
  const orderIds: string[] = [];
  const indices = Array.from({ length: ORDER_COUNT }, (_, i) => i);

  await runPool(indices, 5, async (i) => {
    const customer = customers[i % customers.length] as Actor;
    const key = `sim-${randomUUID()}`;
    const orderPayload = {
      restaurant_id: SEEDED_RESTAURANT_ID,
      items: [{ menu_item_id: SEEDED_MENU_ITEM_ID, quantity: 1 }],
      delivery_address: `Sim Street ${i + 1}`,
      delivery_lat: jitter(CENTER.lat, 0.02),
      delivery_lng: jitter(CENTER.lng, 0.02),
    };

    const created = await postJson('/api/orders', orderPayload, customer.token, {
      'Idempotency-Key': key,
    });
    if (!created.ok) {
      stats.ordersFailed++;
      return;
    }

    const order = created.body as { id: string; total: number };
    stats.ordersCreated++;
    orderIds.push(order.id);

    // Spot-check idempotency replay on the first 5 orders
    if (i < 5) {
      const replay = await postJson('/api/orders', orderPayload, customer.token, {
        'Idempotency-Key': key,
      });
      if (replay.status === 200 && (replay.body as { id?: string }).id === order.id) {
        stats.ordersReplayed++;
      }
    }

    // Pay via signed HMAC-SHA256 webhook
    const eventRaw = JSON.stringify({
      id: `sim-evt-${order.id}`,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: order.total },
    });
    const payRes = await fetch(`${BASE_URL}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Signature': signWebhook(eventRaw),
      },
      body: eventRaw,
    });
    if (payRes.ok) stats.paymentsOk++;
    else stats.paymentsFailed++;
  });

  // 4. Poll rider offers & accept concurrently to verify zero double assignment
  await runPool(riders, 20, async (rider) => {
    const offersRes = await getJson(`/api/riders/${rider.id}/offers`, rider.token);
    if (!offersRes.ok) return;
    const offers = ((offersRes.body as { offers?: Array<{ offer_id: string; order_id: string }> })?.offers) ?? [];
    for (const offer of offers) {
      const acceptRes = await postJson(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, {}, rider.token);
      if (acceptRes.ok) {
        const prev = assignedOrders.get(offer.order_id);
        if (prev && prev !== rider.id) {
          stats.doubleAssignments++;
        }
        assignedOrders.set(offer.order_id, rider.id);
        stats.offersAccepted++;
      }
    }
  });

  clearInterval(pingTimer);

  console.log('\n[sim] === RESULTS ===');
  console.log(JSON.stringify(stats, null, 2));
  if (stats.doubleAssignments > 0) {
    process.exitCode = 1;
  }
}

void main().catch((err) => {
  console.error('[sim] Fatal error:', err);
  process.exit(1);
});
