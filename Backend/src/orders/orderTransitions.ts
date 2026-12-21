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
}

export const ORDER_TRANSITION_TABLE: Readonly<
  Record<OrderStatus, readonly OrderTransition[]>
> = {
  PLACED: [
    // TODO 1: Confirm whether restaurant acceptance or payment success triggers ACCEPTED.
    { to: 'ACCEPTED', allowedRoles: [] },
    // TODO 2: Confirm cancellation permissions for an order that is still PLACED.
    { to: 'CANCELLED', allowedRoles: [] },
  ],
  ACCEPTED: [
    { to: 'READY', allowedRoles: ['restaurant'] },
    // TODO 2: Confirm cancellation permissions after restaurant acceptance.
    { to: 'CANCELLED', allowedRoles: [] },
  ],
  READY: [
    // TODO 3: Confirm pickup and delivery require the rider assigned to this order.
    { to: 'PICKED_UP', allowedRoles: ['rider'] },
  ],
  PICKED_UP: [{ to: 'DELIVERED', allowedRoles: ['rider'] }],
  DELIVERED: [],
  CANCELLED: [],
};
