const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const request = require('supertest');
const { z } = require('zod');
const ApiError = require('../src/errors/ApiError');
const errorHandler = require('../src/middleware/errorHandler');
const validateRequest = require('../src/middleware/validateRequest');

function createApp() {
  const app = express();
  let handlerCalls = 0;

  app.use(express.json());

  app.get(
    '/items/:id',
    validateRequest({
      params: z.object({ id: z.coerce.number().int().positive() }),
      query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(10) }),
    }),
    (req, res) => {
      handlerCalls += 1;
      res.json({ id: req.params.id, limit: req.query.limit });
    },
  );

  app.post(
    '/items',
    validateRequest({
      body: z.object({ name: z.string().trim().min(1) }),
    }),
    (req, res) => {
      handlerCalls += 1;
      res.json(req.body);
    },
  );

  app.get('/forbidden', (req, res, next) => {
    next(new ApiError(403, 'FORBIDDEN', 'Only riders can access this route'));
  });

  app.get('/broken', () => {
    throw new Error('sensitive internal details');
  });

  app.use(errorHandler);

  return { app, getHandlerCalls: () => handlerCalls };
}

test('returns the shared error envelope for application errors', async () => {
  const { app } = createApp();
  const response = await request(app).get('/forbidden');

  assert.equal(response.status, 403);
  assert.deepEqual(response.body, {
    error: {
      code: 'FORBIDDEN',
      message: 'Only riders can access this route',
      details: [],
    },
  });
});

test('validates params and query before handlers and exposes parsed values', async () => {
  const { app } = createApp();
  const response = await request(app).get('/items/12');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { id: 12, limit: 10 });
});

test('aggregates params and query errors without calling the handler', async () => {
  const { app, getHandlerCalls } = createApp();
  const response = await request(app).get('/items/nope?limit=0');

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  assert.equal(response.body.error.message, 'Request validation failed');
  assert.deepEqual(
    response.body.error.details.map(({ path }) => path).sort(),
    ['params.id', 'query.limit'],
  );
  assert.equal(getHandlerCalls(), 0);
});

test('uses transformed body data and blocks invalid bodies before handlers', async () => {
  const { app, getHandlerCalls } = createApp();
  const validResponse = await request(app).post('/items').send({ name: '  Tomato  ' });

  assert.equal(validResponse.status, 200);
  assert.deepEqual(validResponse.body, { name: 'Tomato' });

  const callsBeforeInvalidBody = getHandlerCalls();
  const invalidResponse = await request(app).post('/items').send({ name: '   ' });

  assert.equal(invalidResponse.status, 400);
  assert.equal(invalidResponse.body.error.code, 'VALIDATION_ERROR');
  assert.equal(getHandlerCalls(), callsBeforeInvalidBody);
});

test('normalizes malformed JSON and hides unexpected error details', async () => {
  const { app } = createApp();

  const malformedResponse = await request(app)
    .post('/items')
    .set('Content-Type', 'application/json')
    .send('{"name":');

  assert.equal(malformedResponse.status, 400);
  assert.deepEqual(malformedResponse.body, {
    error: {
      code: 'INVALID_JSON',
      message: 'Request body contains invalid JSON',
      details: [],
    },
  });

  const internalResponse = await request(app).get('/broken');

  assert.equal(internalResponse.status, 500);
  assert.deepEqual(internalResponse.body, {
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
      details: [],
    },
  });
});
