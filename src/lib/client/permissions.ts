import { UserRole } from '@/server/models/user';

export function canCreateContent(role?: UserRole): boolean {
  return role === UserRole.Editor || role === UserRole.Admin;
}

export function canEditContent(role?: UserRole): boolean {
  return role === UserRole.Editor || role === UserRole.Admin;
}

export function canDeleteContent(role?: UserRole): boolean {
  return role === UserRole.Editor || role === UserRole.Admin;
}

export function canManageUsers(role?: UserRole): boolean {
  return role === UserRole.Admin;
}

export function getRoleBadgeColor(role: UserRole): string {
  switch (role) {
    case UserRole.Admin:
      return 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200';
    case UserRole.Editor:
      return 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200';
    case UserRole.Viewer:
      return 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200';
    default:
      return 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200';
  }
}

export function getRoleDisplayName(role: UserRole): string {
  switch (role) {
    case UserRole.Admin:
      return 'Admin';
    case UserRole.Editor:
      return 'Editor';
    case UserRole.Viewer:
      return 'Viewer';
    default:
      return role;
  }
}
