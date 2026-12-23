import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import request from 'supertest';
import app from '../src/app.js';
import { verifyPaymentWebhookSignature } from '../src/payments/payments.signature.js';

const ORDER_ID = '4c4a0da2-9089-48e7-b890-f80d17cabc04';

interface PaymentMockOptions {
  result?: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockPaymentSupabase(options: PaymentMockOptions = {}): {
  calls: Array<{ url: URL; init?: RequestInit }>;
  secret: string;
  restore: () => void;
} {
  const previousEnvironment = {
    projectUrl: process.env.SUPABASE_PROJECT_URL,
    secretKey: process.env.SUPABASE_SECRET_KEY,
    webhookSecret: process.env.PAYMENT_WEBHOOK_SECRET,
  };
  const originalFetch = globalThis.fetch;
  const webhookSecret = randomBytes(32).toString('hex');
  const supabaseSecretKey = randomBytes(32).toString('hex');
  process.env.SUPABASE_PROJECT_URL = 'https://tomato-test.supabase.co';
  process.env.SUPABASE_SECRET_KEY = supabaseSecretKey;
  process.env.PAYMENT_WEBHOOK_SECRET = webhookSecret;

  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    const url = input instanceof URL ? input : new URL(input.toString());
    calls.push(init === undefined ? { url } : { url, init });
    if (
      url.pathname !== '/rest/v1/rpc/process_mock_payment_succeeded' &&
      url.pathname !== '/rest/v1/rpc/process_mock_payment_failed'
    ) {
      return jsonResponse({ message: 'Unexpected Supabase request' }, 404);
    }

    return jsonResponse(
      options.result ?? {
        processed: true,
        duplicate: false,
        payment_status: 'SUCCEEDED',
      },
    );
  };

  return {
    calls,
    secret: webhookSecret,
    restore: () => {
      globalThis.fetch = originalFetch;
      if (previousEnvironment.projectUrl === undefined) {
        delete process.env.SUPABASE_PROJECT_URL;
      } else {
        process.env.SUPABASE_PROJECT_URL = previousEnvironment.projectUrl;
      }
      if (previousEnvironment.secretKey === undefined) {
        delete process.env.SUPABASE_SECRET_KEY;
      } else {
        process.env.SUPABASE_SECRET_KEY = previousEnvironment.secretKey;
      }
      if (previousEnvironment.webhookSecret === undefined) {
        delete process.env.PAYMENT_WEBHOOK_SECRET;
      } else {
        process.env.PAYMENT_WEBHOOK_SECRET = previousEnvironment.webhookSecret;
      }
    },
  };
}

function createEventBody(): Buffer {
  return Buffer.from(
    JSON.stringify({
      id: 'mock-event-1',
      type: 'payment.succeeded',
      data: { order_id: ORDER_ID, amount: 25.5 },
    }),
  );
}

function signBody(body: Buffer, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const digest = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(body)
    .digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

function sendWebhook(body: Buffer, signature: string) {
  return request(app)
    .post('/api/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Signature', signature)
    .send(body.toString('utf8'));
}

test('processes a correctly signed event with exact raw bytes', async () => {
  const supabase = mockPaymentSupabase();
  try {
    const body = createEventBody();
    const signature = signBody(body, supabase.secret);
    assert.equal(
      verifyPaymentWebhookSignature(body, signature, supabase.secret, Math.floor(Date.now() / 1000)),
      true,
    );
    const response = await sendWebhook(body, signature);

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { received: true, duplicate: false });

    const rpcCall = supabase.calls[0];
    assert.ok(rpcCall);
    assert.equal(
      rpcCall.url.pathname,
      '/rest/v1/rpc/process_mock_payment_succeeded',
    );
    assert.equal(new Headers(rpcCall.init?.headers).get('apikey'), process.env.SUPABASE_SECRET_KEY);
    assert.equal(new Headers(rpcCall.init?.headers).get('authorization'), null);
    assert.deepEqual(JSON.parse(String(rpcCall.init?.body)), {
      p_event_id: 'mock-event-1',
      p_order_id: ORDER_ID,
      p_amount: 25.5,
    });
  } finally {
    supabase.restore();
  }
});

test('rejects altered raw bytes without calling persistence', async () => {
  const supabase = mockPaymentSupabase();
  try {
    const originalBody = createEventBody();
    const alteredBody = Buffer.from(originalBody.toString().replace('25.5', '25.6'));
    const response = await sendWebhook(
      alteredBody,
      signBody(originalBody, supabase.secret),
    );

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'INVALID_WEBHOOK_SIGNATURE');
    assert.equal(supabase.calls.length, 0);
  } finally {
    supabase.restore();
  }
});

test('rejects signatures made with the wrong secret', async () => {
  const supabase = mockPaymentSupabase();
  try {
    const body = createEventBody();
    const response = await sendWebhook(
      body,
      signBody(body, randomBytes(32).toString('hex')),
    );

    assert.equal(response.status, 401);
    assert.equal(supabase.calls.length, 0);
  } finally {
    supabase.restore();
  }
});

test('rejects malformed and expired signature headers', async () => {
  const supabase = mockPaymentSupabase();
  try {
    const body = createEventBody();
    const malformed = await sendWebhook(body, 't=not-a-time,v1=not-a-signature');
    const expired = await sendWebhook(
      body,
      signBody(body, supabase.secret, Math.floor(Date.now() / 1000) - 301),
    );

    assert.equal(malformed.status, 401);
    assert.equal(expired.status, 401);
    assert.equal(supabase.calls.length, 0);
  } finally {
    supabase.restore();
  }
});

test('validates event payload only after signature verification', async () => {
  const supabase = mockPaymentSupabase();
  try {
    const body = Buffer.from(
      JSON.stringify({
        id: 'unsupported-event',
        type: 'payment.refunded',
        data: { order_id: ORDER_ID, amount: 25.5 },
      }),
    );
    const response = await sendWebhook(body, signBody(body, supabase.secret));

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'INVALID_PAYMENT_EVENT');
    assert.equal(supabase.calls.length, 0);
  } finally {
    supabase.restore();
  }
});

test('processes a signed payment.failed event and flags auto-cancellation', async () => {
  const supabase = mockPaymentSupabase({
    result: {
      processed: true,
      duplicate: false,
      ignored: false,
      auto_cancelled: true,
      payment_status: 'FAILED',
    },
  });
  try {
    const body = Buffer.from(
      JSON.stringify({
        id: 'mock-failed-3',
        type: 'payment.failed',
        data: { order_id: ORDER_ID, amount: 25.5 },
      }),
    );
    const response = await sendWebhook(body, signBody(body, supabase.secret));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      received: true,
      duplicate: false,
      ignored: false,
      auto_cancelled: true,
    });
    assert.equal(
      supabase.calls[0]?.url.pathname,
      '/rest/v1/rpc/process_mock_payment_failed',
    );
  } finally {
    supabase.restore();
  }
});

test('acknowledges out-of-order payment.failed without downgrading succeeded payment', async () => {
  const supabase = mockPaymentSupabase({
    result: {
      processed: true,
      duplicate: false,
      ignored: true,
      auto_cancelled: false,
      payment_status: 'SUCCEEDED',
    },
  });
  try {
    const body = Buffer.from(
      JSON.stringify({
        id: 'mock-failed-late',
        type: 'payment.failed',
        data: { order_id: ORDER_ID, amount: 25.5 },
      }),
    );
    const response = await sendWebhook(body, signBody(body, supabase.secret));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      received: true,
      duplicate: false,
      ignored: true,
      auto_cancelled: false,
    });
  } finally {
    supabase.restore();
  }
});

test('rejects malformed JSON after verifying its raw-body signature', async () => {
  const supabase = mockPaymentSupabase();
  try {
    const body = Buffer.from('{"id":');
    const response = await sendWebhook(body, signBody(body, supabase.secret));

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'INVALID_JSON');
    assert.equal(supabase.calls.length, 0);
  } finally {
    supabase.restore();
  }
});

test('rejects webhook bodies above the configured limit', async () => {
  const supabase = mockPaymentSupabase();
  try {
    const response = await sendWebhook(Buffer.alloc(65 * 1024, 'x'), 'invalid');

    assert.equal(response.status, 413);
    assert.equal(response.body.error.code, 'PAYLOAD_TOO_LARGE');
    assert.equal(supabase.calls.length, 0);
  } finally {
    supabase.restore();
  }
});

test('acknowledges idempotent duplicate deliveries', async () => {
  const supabase = mockPaymentSupabase({
    result: { processed: true, duplicate: true, payment_status: 'SUCCEEDED' },
  });
  try {
    const body = createEventBody();
    const response = await sendWebhook(body, signBody(body, supabase.secret));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { received: true, duplicate: true });
  } finally {
    supabase.restore();
  }
});

test('does not acknowledge an amount mismatch as a successful payment', async () => {
  const supabase = mockPaymentSupabase({
    result: { error: 'PAYMENT_AMOUNT_MISMATCH' },
  });
  try {
    const body = createEventBody();
    const response = await sendWebhook(body, signBody(body, supabase.secret));

    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'PAYMENT_AMOUNT_MISMATCH');
  } finally {
    supabase.restore();
  }
});

test('fails explicitly when the signing secret is not configured', async () => {
  const supabase = mockPaymentSupabase();
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  try {
    delete process.env.PAYMENT_WEBHOOK_SECRET;
    const body = createEventBody();
    const response = await sendWebhook(body, signBody(body, secret ?? ''));

    assert.equal(response.status, 500);
    assert.equal(response.body.error.code, 'PAYMENT_CONFIGURATION_ERROR');
    assert.equal(supabase.calls.length, 0);
  } finally {
    supabase.restore();
  }
});

test('documents the required payment webhook contract in OpenAPI', async () => {
  const response = await request(app).get('/openapi.json');

  assert.equal(response.status, 200);
  const webhook = response.body.paths['/api/payments/webhook'].post;
  assert.equal(webhook.parameters[0].name, 'X-Signature');
  assert.equal(
    webhook.requestBody.content['application/json'].schema.properties.type.enum[0],
    'payment.succeeded',
  );
});
