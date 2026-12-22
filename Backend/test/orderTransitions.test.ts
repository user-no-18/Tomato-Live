import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ORDER_TRANSITION_TABLE,
  OrderTransitionError,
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

function expectTransitionError(
  action: () => void,
  code: string,
): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof OrderTransitionError);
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

  expectTransitionError(
    () =>
      assertOrderTransition(
        'PLACED',
        'ACCEPTED',
        actor('restaurant', RESTAURANT_ID),
        { ...context, paymentSucceeded: false },
      ),
    'PAYMENT_REQUIRED',
  );
  expectTransitionError(
    () =>
      assertOrderTransition(
        'PLACED',
        'ACCEPTED',
        actor('restaurant', 'another-restaurant'),
        context,
      ),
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

  expectTransitionError(
    () => assertOrderTransition('ACCEPTED', 'CANCELLED', actor('customer', CUSTOMER_ID), context),
    'FORBIDDEN',
  );
  expectTransitionError(
    () =>
      assertOrderTransition(
        'PLACED',
        'CANCELLED',
        actor('customer', 'another-customer'),
        context,
      ),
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

  expectTransitionError(
    () => assertOrderTransition('READY', 'PICKED_UP', actor('rider', 'other-rider'), context),
    'FORBIDDEN',
  );
});

test('admin cannot bypass the transition graph', () => {
  expectTransitionError(
    () => assertOrderTransition('PLACED', 'DELIVERED', actor('admin', 'admin-user'), context),
    'INVALID_ORDER_TRANSITION',
  );
  expectTransitionError(
    () => assertOrderTransition('DELIVERED', 'CANCELLED', actor('admin', 'admin-user'), context),
    'INVALID_ORDER_TRANSITION',
  );
  expectTransitionError(
    () => assertOrderTransition('ACCEPTED', 'READY', actor('admin', 'admin-user'), context),
    'FORBIDDEN',
  );
});
