import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import request from 'supertest';
import errorHandler from '../src/middleware/errorHandler.js';
import { requireRoles, userMiddleware } from '../src/middleware/userMiddleware.js';

const USER_ID = 'f7d8bd25-52d0-44d8-9d28-74f733f97bd9';

function setSupabaseEnvironment(): () => void {
  const previousVariables = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_PROJECT_URL: process.env.SUPABASE_PROJECT_URL,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_PUBLISH_KEY: process.env.SUPABASE_PUBLISH_KEY,
  };

  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  process.env.SUPABASE_PROJECT_URL = 'https://tomato-test.supabase.co';
  process.env.SUPABASE_PUBLISH_KEY = 'sb_publishable_test';

  return () => {
    for (const [name, value] of Object.entries(previousVariables)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createAuthenticatedApp() {
  const app = express();

  app.get('/rider', userMiddleware, requireRoles('rider'), (req, res) => {
    res.json(req.user);
  });
  app.use(errorHandler);

  return app;
}

test('requires a bearer token before contacting Supabase', async () => {
  const app = createAuthenticatedApp();
  const response = await request(app).get('/rider');

  assert.equal(response.status, 401);
  assert.deepEqual(response.body.error, {
    code: 'UNAUTHENTICATED',
    message: 'A valid bearer token is required',
    details: [],
  });
});

test('verifies identity with Supabase and reads the role from the protected profile row', async () => {
  const restoreEnvironment = setSupabaseEnvironment();
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: URL; headers: Headers }> = [];
  globalThis.fetch = async (input, init) => {
    const url = input instanceof URL ? input : new URL(input.toString());
    const headers = new Headers(init?.headers);
    calls.push({ url, headers });

    if (url.pathname === '/auth/v1/user') {
      return jsonResponse({ id: USER_ID });
    }
    if (url.pathname === '/rest/v1/users') {
      return jsonResponse([{ id: USER_ID, role: 'rider' }]);
    }
    return jsonResponse({}, 404);
  };

  try {
    const response = await request(createAuthenticatedApp())
      .get('/rider')
      .set('Authorization', 'Bearer supabase-issued-access-token');

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { id: USER_ID, role: 'rider' });
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.url.pathname, '/auth/v1/user');
    assert.equal(calls[1]?.url.pathname, '/rest/v1/users');
    assert.equal(calls[1]?.url.searchParams.get('id'), `eq.${USER_ID}`);
    assert.equal(calls[1]?.url.searchParams.get('select'), 'id,role');
    assert.equal(calls[1]?.headers.get('authorization'), 'Bearer supabase-issued-access-token');
    assert.equal(calls[1]?.headers.get('apikey'), 'sb_publishable_test');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test('rejects a valid user whose database role is not allowed on the route', async () => {
  const restoreEnvironment = setSupabaseEnvironment();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = input instanceof URL ? input : new URL(input.toString());
    if (url.pathname === '/auth/v1/user') {
      return jsonResponse({ id: USER_ID });
    }
    return jsonResponse([{ id: USER_ID, role: 'customer' }]);
  };

  try {
    const response = await request(createAuthenticatedApp())
      .get('/rider')
      .set('Authorization', 'Bearer supabase-issued-access-token');

    assert.equal(response.status, 403);
    assert.deepEqual(response.body.error, {
      code: 'FORBIDDEN',
      message: 'Only riders can access this route',
      details: [],
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test('rejects expired or invalid Supabase tokens', async () => {
  const restoreEnvironment = setSupabaseEnvironment();
  const originalFetch = globalThis.fetch;
  let profileLookupCalled = false;
  globalThis.fetch = async (input) => {
    const url = input instanceof URL ? input : new URL(input.toString());
    if (url.pathname === '/auth/v1/user') {
      return jsonResponse({ message: 'Invalid token' }, 401);
    }
    profileLookupCalled = true;
    return jsonResponse([]);
  };

  try {
    const response = await request(createAuthenticatedApp())
      .get('/rider')
      .set('Authorization', 'Bearer invalid-access-token');

    assert.equal(response.status, 401);
    assert.equal(profileLookupCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});
