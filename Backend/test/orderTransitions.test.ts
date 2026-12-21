import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/errors/ApiError.js';
import {
  ORDER_TRANSITION_TABLE,
  assertOrderTransition,
  type OrderStatus,
  type TransitionActor,
  type TransitionContext,
} from '../src/orders/orderTransitions.js';

const CUSTOMER_ID = 'customer-user';
const RESTAURANT_ID = 'restaurant-user';
const RIDER_ID = 'assigned-rider';

const context: TransitionContext = {
  paymentSucceeded: true,
  customerId: CUSTOMER_ID,
  restaurantId: RESTAURANT_ID,
  assignedRiderId: RIDER_ID,
};

function actor(role: TransitionActor['role'], id: string): TransitionActor {
  return { role, id };
}

function expectApiError(
  action: () => void,
  statusCode: number,
  code: string,
): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.statusCode, statusCode);
    assert.equal(error.code, code);
    return true;
  });
}

test('exposes only the defined legal transition edges', () => {
  const edges = Object.fromEntries(
    Object.entries(ORDER_TRANSITION_TABLE).map(([from, transitions]) => [
      from,
      transitions.map(({ to }) => to),
    ]),
  );

  assert.deepEqual(edges, {
    PLACED: ['ACCEPTED', 'CANCELLED'],
    ACCEPTED: ['READY', 'CANCELLED'],
    READY: ['PICKED_UP'],
    PICKED_UP: ['DELIVERED'],
    DELIVERED: [],
    CANCELLED: [],
  } satisfies Record<OrderStatus, OrderStatus[]>);
});

test('restaurant can accept only its paid order', () => {
  assert.doesNotThrow(() =>
    assertOrderTransition(
      'PLACED',
      'ACCEPTED',
      actor('restaurant', RESTAURANT_ID),
      context,
    ),
  );

  expectApiError(
    () =>
      assertOrderTransition(
        'PLACED',
        'ACCEPTED',
        actor('restaurant', RESTAURANT_ID),
        { ...context, paymentSucceeded: false },
      ),
    409,
    'PAYMENT_REQUIRED',
  );
  expectApiError(
    () =>
      assertOrderTransition(
        'PLACED',
        'ACCEPTED',
        actor('restaurant', 'another-restaurant'),
        context,
      ),
    403,
    'FORBIDDEN',
  );
});

test('enforces the requested cancellation roles and order ownership', () => {
  assert.doesNotThrow(() =>
    assertOrderTransition('PLACED', 'CANCELLED', actor('customer', CUSTOMER_ID), context),
  );
  assert.doesNotThrow(() =>
    assertOrderTransition(
      'PLACED',
      'CANCELLED',
      actor('restaurant', RESTAURANT_ID),
      context,
    ),
  );
  assert.doesNotThrow(() =>
    assertOrderTransition('PLACED', 'CANCELLED', actor('admin', 'admin-user'), context),
  );
  assert.doesNotThrow(() =>
    assertOrderTransition(
      'ACCEPTED',
      'CANCELLED',
      actor('restaurant', RESTAURANT_ID),
      context,
    ),
  );
  assert.doesNotThrow(() =>
    assertOrderTransition('ACCEPTED', 'CANCELLED', actor('admin', 'admin-user'), context),
  );

  expectApiError(
    () => assertOrderTransition('ACCEPTED', 'CANCELLED', actor('customer', CUSTOMER_ID), context),
    403,
    'FORBIDDEN',
  );
  expectApiError(
    () =>
      assertOrderTransition(
        'PLACED',
        'CANCELLED',
        actor('customer', 'another-customer'),
        context,
      ),
    403,
    'FORBIDDEN',
  );
});

test('requires the assigned rider while allowing explicit admin overrides', () => {
  assert.doesNotThrow(() =>
    assertOrderTransition('READY', 'PICKED_UP', actor('rider', RIDER_ID), context),
  );
  assert.doesNotThrow(() =>
    assertOrderTransition(
      'PICKED_UP',
      'DELIVERED',
      actor('rider', RIDER_ID),
      context,
    ),
  );
  assert.doesNotThrow(() =>
    assertOrderTransition('READY', 'PICKED_UP', actor('admin', 'admin-user'), context),
  );
  assert.doesNotThrow(() =>
    assertOrderTransition(
      'PICKED_UP',
      'DELIVERED',
      actor('admin', 'admin-user'),
      context,
    ),
  );

  expectApiError(
    () => assertOrderTransition('READY', 'PICKED_UP', actor('rider', 'other-rider'), context),
    403,
    'FORBIDDEN',
  );
});

test('admin cannot bypass the transition graph', () => {
  expectApiError(
    () => assertOrderTransition('PLACED', 'DELIVERED', actor('admin', 'admin-user'), context),
    409,
    'INVALID_ORDER_TRANSITION',
  );
  expectApiError(
    () => assertOrderTransition('DELIVERED', 'CANCELLED', actor('admin', 'admin-user'), context),
    409,
    'INVALID_ORDER_TRANSITION',
  );
  expectApiError(
    () => assertOrderTransition('ACCEPTED', 'READY', actor('admin', 'admin-user'), context),
    403,
    'FORBIDDEN',
  );
});
