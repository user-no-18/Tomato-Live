export const USER_ROLES = ['customer', 'restaurant', 'rider', 'admin'] as const;

export type UserRole = (typeof USER_ROLES)[number];

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
}
