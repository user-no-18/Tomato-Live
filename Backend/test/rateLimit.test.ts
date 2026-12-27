import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import request from 'supertest';
import errorHandler from '../src/middleware/errorHandler.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';

test('allows requests within limit and rejects excess with 429 RATE_LIMITED', async () => {
  const app = express();
  app.use(
    '/limited',
    createRateLimiter({
      windowMs: 10_000,
      maxRequests: 2,
      keyGenerator: () => 'test-user-1',
    }),
    (_req, res) => {
      res.json({ ok: true });
    },
  );
  app.use(errorHandler);

  const r1 = await request(app).get('/limited');
  assert.equal(r1.status, 200);
  assert.equal(r1.headers['x-ratelimit-remaining'], '1');

  const r2 = await request(app).get('/limited');
  assert.equal(r2.status, 200);
  assert.equal(r2.headers['x-ratelimit-remaining'], '0');

  const r3 = await request(app).get('/limited');
  assert.equal(r3.status, 429);
  assert.equal(r3.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(r3.headers['retry-after']) >= 1);
});
