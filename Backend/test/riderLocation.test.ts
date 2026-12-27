import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import request from 'supertest';
import errorHandler from '../src/middleware/errorHandler.js';
import {
  createRedisRiderLocationStore,
  pruneStaleRiders,
  RIDERS_GEO_KEY,
  RIDERS_LAST_PING_KEY,
  type RiderRedisClient,
} from '../src/riders/riders.repository.js';
import { createRidersController } from '../src/riders/riders.controller.js';
import { createRidersRouter } from '../src/riders/riders.routes.js';
import { createRidersService } from '../src/riders/riders.service.js';

const RIDER_A = '30000000-0000-4000-8000-000000000001';
const RIDER_B = '30000000-0000-4000-8000-000000000002';
const ADMIN_ID = '40000000-0000-4000-8000-000000000001';

function createFakeRedis(): RiderRedisClient {
  const geo = new Map<string, { lat: number; lng: number }>();
  const lastPing = new Map<string, number>();

  function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const sinLat = Math.sin(dLat / 2);
    const sinLng = Math.sin(dLng / 2);
    const h =
      sinLat * sinLat +
      Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
    return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
  }

  return {
    async geoAdd(key, toAdd) {
      assert.equal(key, RIDERS_GEO_KEY);
      geo.set(toAdd.member, { lat: toAdd.latitude, lng: toAdd.longitude });
      return 1;
    },
    async zAdd(key, member) {
      assert.equal(key, RIDERS_LAST_PING_KEY);
      lastPing.set(member.value, member.score);
      return 1;
    },
    async geoSearchWith(key, from, by, _replyWith, options) {
      assert.equal(key, RIDERS_GEO_KEY);
      const origin = { lat: from.latitude, lng: from.longitude };
      return [...geo.entries()]
        .map(([member, coords]) => ({
          member,
          distance: haversineMeters(origin, coords),
          coords,
        }))
        .filter((entry) => entry.distance <= by.radius)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, options.COUNT)
        .map((entry) => ({
          member: entry.member,
          distance: entry.distance.toFixed(2),
          coordinates: {
            latitude: String(entry.coords.lat),
            longitude: String(entry.coords.lng),
          },
        }));
    },
    async zScore(key, member) {
      assert.equal(key, RIDERS_LAST_PING_KEY);
      return lastPing.get(member) ?? null;
    },
    async zmScore(key, members) {
      assert.equal(key, RIDERS_LAST_PING_KEY);
      return members.map((member) => lastPing.get(member) ?? null);
    },
    async zRangeByScore(key, _min, max) {
      assert.equal(key, RIDERS_LAST_PING_KEY);
      const maxNum = Number(max);
      return [...lastPing.entries()]
        .filter(([, score]) => score <= maxNum)
        .map(([member]) => member);
    },
    async zRem(key, members) {
      const list = Array.isArray(members) ? members : [members];
      const map = key === RIDERS_GEO_KEY ? geo : lastPing;
      let removed = 0;
      for (const member of list) {
        if (map.delete(member)) removed += 1;
      }
      return removed;
    },
  };
}

test('sorts nearby riders by distance and excludes riders silent for >= 60 seconds', async () => {
  const redis = createFakeRedis();
  const store = createRedisRiderLocationStore(redis);
  const now = 1_700_000_000_000;

  // Rider A is closer (pinged exactly 60s ago -> offline)
  await store.recordPing({ riderId: RIDER_A, lat: 12.9716, lng: 77.5946, recordedAtMs: now - 60_000 });
  // Rider B is slightly farther (pinged 59.999s ago -> still online)
  await store.recordPing({ riderId: RIDER_B, lat: 12.9720, lng: 77.5950, recordedAtMs: now - 59_999 });

  assert.equal(await store.isRiderOnline(RIDER_A, now), false);
  assert.equal(await store.isRiderOnline(RIDER_B, now), true);

  const nearby = await store.findNearbyOnlineRiders(
    { lat: 12.9716, lng: 77.5946 },
    5000,
    now,
    10,
  );
  assert.equal(nearby.length, 1);
  assert.equal(nearby[0]?.riderId, RIDER_B);

  const pruned = await pruneStaleRiders(redis, now);
  assert.equal(pruned, 1);
});

test('allows rider self-ping and admin ping, rejects other riders and invalid coords', async () => {
  const previousUrl = process.env.SUPABASE_PROJECT_URL;
  const previousPublishKey = process.env.SUPABASE_PUBLISH_KEY;
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_PROJECT_URL = 'https://tomato-test.supabase.co';
  process.env.SUPABASE_PUBLISH_KEY = 'sb_publishable_test';

  let currentActor: { id: string; role: string } = { id: RIDER_A, role: 'rider' };
  globalThis.fetch = async (input) => {
    const url = input instanceof URL ? input : new URL(input.toString());
    if (url.pathname === '/auth/v1/user') {
      return new Response(JSON.stringify({ id: currentActor.id }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.pathname === '/rest/v1/users') {
      return new Response(JSON.stringify([currentActor]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  };

  const redis = createFakeRedis();
  const service = createRidersService(createRedisRiderLocationStore(redis));
  const testApp = express();
  testApp.use(express.json());
  testApp.use('/api/riders', createRidersRouter(createRidersController(service)));
  testApp.use(errorHandler);

  try {
    // Rider pings own ID -> 200
    const own = await request(testApp)
      .post(`/api/riders/${RIDER_A}/location`)
      .set('Authorization', 'Bearer token')
      .send({ lat: 12.9716, lng: 77.5946 });
    assert.equal(own.status, 200);
    assert.equal(own.body.rider_id, RIDER_A);

    // Rider tries to ping another rider -> 403
    const other = await request(testApp)
      .post(`/api/riders/${RIDER_B}/location`)
      .set('Authorization', 'Bearer token')
      .send({ lat: 12.9716, lng: 77.5946 });
    assert.equal(other.status, 403);
    assert.equal(other.body.error.code, 'FORBIDDEN');

    // Admin can ping any rider -> 200
    currentActor = { id: ADMIN_ID, role: 'admin' };
    const adminPing = await request(testApp)
      .post(`/api/riders/${RIDER_B}/location`)
      .set('Authorization', 'Bearer token')
      .send({ lat: 12.972, lng: 77.595 });
    assert.equal(adminPing.status, 200);

    // Out-of-range latitude -> 400
    const badCoords = await request(testApp)
      .post(`/api/riders/${RIDER_B}/location`)
      .set('Authorization', 'Bearer token')
      .send({ lat: 95, lng: 77.595 });
    assert.equal(badCoords.status, 400);
    assert.equal(badCoords.body.error.code, 'VALIDATION_ERROR');
  } finally {
    globalThis.fetch = originalFetch;
    if (previousUrl === undefined) delete process.env.SUPABASE_PROJECT_URL;
    else process.env.SUPABASE_PROJECT_URL = previousUrl;
    if (previousPublishKey === undefined) delete process.env.SUPABASE_PUBLISH_KEY;
    else process.env.SUPABASE_PUBLISH_KEY = previousPublishKey;
  }
});
