import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import app from '../src/app.js';

const CUSTOMER_ID = 'f7d8bd25-52d0-44d8-9d28-74f733f97bd9';
const RESTAURANT_ID = '862d76b0-cf83-4a34-8d86-4c60c2e9c3d6';
const MENU_ITEM_ID = 'f30f5b5e-a5a7-45dc-8d6a-4b3588b1fd2f';
const ORDER_ID = '4c4a0da2-9089-48e7-b890-f80d17cabc04';

interface SupabaseMockOptions {
  role?: string;
  createResult?: unknown;
  transitionResult?: unknown;
  orderRows?: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockSupabase(options: SupabaseMockOptions = {}): {
  calls: Array<{ url: URL; init?: RequestInit }>;
  restore: () => void;
} {
  const previousUrl = process.env.SUPABASE_PROJECT_URL;
  const previousPublishKey = process.env.SUPABASE_PUBLISH_KEY;
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_PROJECT_URL = 'https://tomato-test.supabase.co';
  process.env.SUPABASE_PUBLISH_KEY = 'sb_publishable_test';

  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    const url = input instanceof URL ? input : new URL(input.toString());
    calls.push(init === undefined ? { url } : { url, init });

    if (url.pathname === '/auth/v1/user') {
      return jsonResponse({ id: CUSTOMER_ID });
    }
    if (url.pathname === '/rest/v1/users') {
      return jsonResponse([{ id: CUSTOMER_ID, role: options.role ?? 'customer' }]);
    }
    if (url.pathname === '/rest/v1/rpc/create_order') {
      return jsonResponse(
        options.createResult ?? {
          replayed: false,
          order: { id: ORDER_ID, status: 'PLACED', total: 25.5 },
        },
      );
    }
    if (url.pathname === '/rest/v1/rpc/transition_order_status') {
      return jsonResponse(
        options.transitionResult ?? {
          order: { id: ORDER_ID, status: 'ACCEPTED', payment_status: 'SUCCEEDED', total: 25.5 },
        },
      );
    }
    if (url.pathname === '/rest/v1/orders') {
      return jsonResponse(options.orderRows ?? []);
    }
    return jsonResponse({ message: 'Unexpected Supabase request' }, 404);
  };

  return {
    calls,
    restore: () => {
      globalThis.fetch = originalFetch;
      if (previousUrl === undefined) {
        delete process.env.SUPABASE_PROJECT_URL;
      } else {
        process.env.SUPABASE_PROJECT_URL = previousUrl;
      }
      if (previousPublishKey === undefined) {
        delete process.env.SUPABASE_PUBLISH_KEY;
      } else {
        process.env.SUPABASE_PUBLISH_KEY = previousPublishKey;
      }
    },
  };
}

const validOrderRequest = {
  restaurant_id: RESTAURANT_ID,
  items: [{ menu_item_id: MENU_ITEM_ID, quantity: 2 }],
  delivery_address: '42 Tomato Street',
  delivery_lat: 12.97,
  delivery_lng: 77.59,
};

test('requires a customer-scoped idempotency key before creating an order', async () => {
  const supabase = mockSupabase();
  try {
    const response = await request(app)
      .post('/api/orders')
      .set('Authorization', 'Bearer test-access-token')
      .send(validOrderRequest);

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.equal(
      supabase.calls.some(({ url }) => url.pathname === '/rest/v1/rpc/create_order'),
      false,
    );
  } finally {
    supabase.restore();
  }
});

test('creates an order using the server-side atomic RPC and returns its summary', async () => {
  const supabase = mockSupabase();
  try {
    const response = await request(app)
      .post('/api/orders')
      .set('Authorization', 'Bearer test-access-token')
      .set('Idempotency-Key', 'customer-order-1')
      .send(validOrderRequest);

    assert.equal(response.status, 201);
    assert.deepEqual(response.body, {
      id: ORDER_ID,
      status: 'PLACED',
      total: 25.5,
    });

    const rpcCall = supabase.calls.find(
      ({ url }) => url.pathname === '/rest/v1/rpc/create_order',
    );
    assert.ok(rpcCall);
    assert.equal(rpcCall.init?.method, 'POST');
    assert.equal(
      new Headers(rpcCall.init?.headers).get('authorization'),
      'Bearer test-access-token',
    );
    assert.deepEqual(JSON.parse(String(rpcCall.init?.body)), {
      p_restaurant_id: RESTAURANT_ID,
      p_items: [{ menu_item_id: MENU_ITEM_ID, quantity: 2 }],
      p_delivery_address: '42 Tomato Street',
      p_delivery_lat: 12.97,
      p_delivery_lng: 77.59,
      p_idempotency_key: 'customer-order-1',
    });
  } finally {
    supabase.restore();
  }
});

test('returns the original order on an idempotent retry', async () => {
  const supabase = mockSupabase({
    createResult: {
      replayed: true,
      order: { id: ORDER_ID, status: 'PLACED', total: 25.5 },
    },
  });
  try {
    const response = await request(app)
      .post('/api/orders')
      .set('Authorization', 'Bearer test-access-token')
      .set('Idempotency-Key', 'customer-order-1')
      .send(validOrderRequest);

    assert.equal(response.status, 200);
    assert.equal(response.body.id, ORDER_ID);
  } finally {
    supabase.restore();
  }
});

test('returns conflict when an idempotency key is reused with a different request', async () => {
  const supabase = mockSupabase({
    createResult: { error: 'IDEMPOTENCY_CONFLICT' },
  });
  try {
    const response = await request(app)
      .post('/api/orders')
      .set('Authorization', 'Bearer test-access-token')
      .set('Idempotency-Key', 'customer-order-1')
      .send(validOrderRequest);

    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'IDEMPOTENCY_CONFLICT');
  } finally {
    supabase.restore();
  }
});

test('rejects non-customer actors before calling the create RPC', async () => {
  const supabase = mockSupabase({ role: 'restaurant' });
  try {
    const response = await request(app)
      .post('/api/orders')
      .set('Authorization', 'Bearer test-access-token')
      .set('Idempotency-Key', 'restaurant-order-1')
      .send(validOrderRequest);

    assert.equal(response.status, 403);
    assert.equal(
      supabase.calls.some(({ url }) => url.pathname === '/rest/v1/rpc/create_order'),
      false,
    );
  } finally {
    supabase.restore();
  }
});

test('rejects client-supplied prices instead of trusting them for totals', async () => {
  const supabase = mockSupabase();
  try {
    const response = await request(app)
      .post('/api/orders')
      .set('Authorization', 'Bearer test-access-token')
      .set('Idempotency-Key', 'customer-order-price-override')
      .send({
        ...validOrderRequest,
        items: [{ ...validOrderRequest.items[0], unit_price: 0.01 }],
      });

    assert.equal(response.status, 400);
    assert.equal(
      supabase.calls.some(({ url }) => url.pathname === '/rest/v1/rpc/create_order'),
      false,
    );
  } finally {
    supabase.restore();
  }
});

test('returns order details for an authorized participant', async () => {
  const supabase = mockSupabase({
    orderRows: [
      {
        id: ORDER_ID,
        status: 'PLACED',
        payment_status: 'PENDING',
        total: 25.5,
        restaurant_id: RESTAURANT_ID,
        delivery_address: '42 Tomato Street',
        delivery_lat: 12.97,
        delivery_lng: 77.59,
        created_at: '2026-12-21T00:00:00+00:00',
        items: [
          {
            id: 'a8ab395a-4d18-4520-9081-26550706977a',
            menu_item_id: MENU_ITEM_ID,
            item_name: 'Tomato bowl',
            quantity: 2,
            unit_price: 12.75,
            line_total: 25.5,
          },
        ],
      },
    ],
  });
  try {
    const response = await request(app)
      .get(`/api/orders/${ORDER_ID}`)
      .set('Authorization', 'Bearer test-access-token');

    assert.equal(response.status, 200);
    assert.equal(response.body.id, ORDER_ID);
    assert.equal(response.body.payment_status, 'PENDING');
    assert.equal(response.body.total, 25.5);
    assert.equal(response.body.items.length, 1);
    assert.equal(response.body.items[0].item_name, 'Tomato bowl');
  } finally {
    supabase.restore();
  }
});

test('serves the OpenAPI specification and Swagger UI', async () => {
  const spec = await request(app).get('/openapi.json');
  assert.equal(spec.status, 200);
  assert.equal(spec.body.paths['/api/orders'].post.parameters[0].name, 'Idempotency-Key');

  const docs = await request(app).get('/docs/');
  assert.equal(docs.status, 200);
  assert.match(docs.text, /swagger-ui/);
});

test('returns 404 when RLS hides or cannot find the requested order', async () => {
  const supabase = mockSupabase();
  try {
    const response = await request(app)
      .get(`/api/orders/${ORDER_ID}`)
      .set('Authorization', 'Bearer test-access-token');

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'ORDER_NOT_FOUND');
  } finally {
    supabase.restore();
  }
});

test('validates the order ID before querying Supabase', async () => {
  const supabase = mockSupabase();
  try {
    const response = await request(app)
      .get('/api/orders/not-a-uuid')
      .set('Authorization', 'Bearer test-access-token');

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.equal(
      supabase.calls.some(({ url }) => url.pathname === '/rest/v1/orders'),
      false,
    );
  } finally {
    supabase.restore();
  }
});

test('transitions an order status via the atomic RPC', async () => {
  const supabase = mockSupabase({ role: 'restaurant' });
  try {
    const response = await request(app)
      .post(`/api/orders/${ORDER_ID}/status`)
      .set('Authorization', 'Bearer test-access-token')
      .send({ status: 'ACCEPTED' });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      id: ORDER_ID,
      status: 'ACCEPTED',
      payment_status: 'SUCCEEDED',
      total: 25.5,
    });
  } finally {
    supabase.restore();
  }
});

test('blocks accepting an unpaid order with 409 PAYMENT_REQUIRED', async () => {
  const supabase = mockSupabase({
    role: 'restaurant',
    transitionResult: { error: 'PAYMENT_REQUIRED' },
  });
  try {
    const response = await request(app)
      .post(`/api/orders/${ORDER_ID}/status`)
      .set('Authorization', 'Bearer test-access-token')
      .send({ status: 'ACCEPTED' });

    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'PAYMENT_REQUIRED');
  } finally {
    supabase.restore();
  }
});

test('rejects illegal transitions and unknown status strings', async () => {
  const supabase = mockSupabase({
    role: 'admin',
    transitionResult: { error: 'INVALID_ORDER_TRANSITION' },
  });
  try {
    const illegal = await request(app)
      .post(`/api/orders/${ORDER_ID}/status`)
      .set('Authorization', 'Bearer test-access-token')
      .send({ status: 'DELIVERED' });
    assert.equal(illegal.status, 409);
    assert.equal(illegal.body.error.code, 'INVALID_ORDER_TRANSITION');

    const badEnum = await request(app)
      .post(`/api/orders/${ORDER_ID}/status`)
      .set('Authorization', 'Bearer test-access-token')
      .send({ status: 'COOKING' });
    assert.equal(badEnum.status, 400);
    assert.equal(badEnum.body.error.code, 'VALIDATION_ERROR');
  } finally {
    supabase.restore();
  }
});
