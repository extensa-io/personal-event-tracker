import { UserRole } from '@/server/models/user';

export const Permissions = {
  READ: 'read',
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  MANAGE_USERS: 'manage_users'
} as const;

export type Permission = typeof Permissions[keyof typeof Permissions];

export const rolePermissions: Record<UserRole, Permission[]> = {
  [UserRole.Viewer]: [Permissions.READ],
  [UserRole.Editor]: [
    Permissions.READ,
    Permissions.CREATE,
    Permissions.UPDATE,
    Permissions.DELETE
  ],
  [UserRole.Admin]: [
    Permissions.READ,
    Permissions.CREATE,
    Permissions.UPDATE,
    Permissions.DELETE,
    Permissions.MANAGE_USERS
  ]
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return rolePermissions[role].includes(permission);
}
