import type { UserRole } from '../auth/user.js';

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'READY',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface OrderTransition {
  to: OrderStatus;
  allowedRoles: readonly UserRole[];
  requiresPaymentSucceeded?: true;
  requiresAssignedRider?: true;
}

export interface TransitionActor {
  id: string;
  role: UserRole;
}

export interface TransitionContext {
  paymentSucceeded: boolean;
  customerId: string | null;
  restaurantId: string | null;
  assignedRiderId: string | null;
}

export type OrderTransitionErrorCode =
  | 'INVALID_ORDER_TRANSITION'
  | 'FORBIDDEN'
  | 'PAYMENT_REQUIRED';

export class OrderTransitionError extends Error {
  constructor(readonly code: OrderTransitionErrorCode, message: string) {
    super(message);
    this.name = 'OrderTransitionError';
  }
}

export const ORDER_TRANSITION_TABLE: Readonly<
  Record<OrderStatus, readonly OrderTransition[]>
> = {
  PLACED: [
    {
      to: 'ACCEPTED',
      allowedRoles: ['restaurant'],
      // Prevents a restaurant accepting an order before payment succeeds.
      requiresPaymentSucceeded: true,
    },
    { to: 'CANCELLED', allowedRoles: ['customer', 'restaurant', 'admin'] },
  ],
  ACCEPTED: [
    { to: 'READY', allowedRoles: ['restaurant'] },
    { to: 'CANCELLED', allowedRoles: ['restaurant', 'admin'] },
  ],
  READY: [
    {
      to: 'PICKED_UP',
      allowedRoles: ['rider', 'admin'],
      // Prevents a different rider from claiming pickup; admin is an explicit override.
      requiresAssignedRider: true,
    },
  ],
  PICKED_UP: [
    {
      to: 'DELIVERED',
      allowedRoles: ['rider', 'admin'],
      // Prevents a different rider from completing delivery; admin is an explicit override.
      requiresAssignedRider: true,
    },
  ],
  DELIVERED: [],
  CANCELLED: [],
};

export function assertOrderTransition(
  from: OrderStatus,
  to: OrderStatus,
  actor: TransitionActor,
  context: TransitionContext,
): void {
  const transition = ORDER_TRANSITION_TABLE[from].find((candidate) => candidate.to === to);
  if (!transition) {
    throw new OrderTransitionError(
      'INVALID_ORDER_TRANSITION',
      `Order cannot transition from ${from} to ${to}`,
    );
  }

  if (!transition.allowedRoles.includes(actor.role)) {
    throw new OrderTransitionError(
      'FORBIDDEN',
      `Role ${actor.role} cannot transition an order from ${from} to ${to}`,
    );
  }

  if (actor.role === 'customer' && context.customerId !== actor.id) {
    throw new OrderTransitionError(
      'FORBIDDEN',
      'Only the customer who placed the order can cancel it',
    );
  }
  if (actor.role === 'restaurant' && context.restaurantId !== actor.id) {
    throw new OrderTransitionError(
      'FORBIDDEN',
      'Only the order restaurant can change its status',
    );
  }
  if (
    transition.requiresAssignedRider &&
    actor.role === 'rider' &&
    context.assignedRiderId !== actor.id
  ) {
    throw new OrderTransitionError(
      'FORBIDDEN',
      'Only the assigned rider can change this order status',
    );
  }
  if (transition.requiresPaymentSucceeded && !context.paymentSucceeded) {
    throw new OrderTransitionError(
      'PAYMENT_REQUIRED',
      'Order cannot be accepted until payment succeeds',
    );
  }
}
