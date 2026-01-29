import { describe, it, expect } from 'vitest';
import { UserRole } from '../src/server/models/user';
import { Permissions, hasPermission } from '../src/lib/permissions';

describe('Permission System', () => {
  describe('Viewer Role', () => {
    it('should only have READ permission', () => {
      expect(hasPermission(UserRole.Viewer, Permissions.READ)).toBe(true);
      expect(hasPermission(UserRole.Viewer, Permissions.CREATE)).toBe(false);
      expect(hasPermission(UserRole.Viewer, Permissions.UPDATE)).toBe(false);
      expect(hasPermission(UserRole.Viewer, Permissions.DELETE)).toBe(false);
      expect(hasPermission(UserRole.Viewer, Permissions.MANAGE_USERS)).toBe(false);
    });
  });

  describe('Editor Role', () => {
    it('should have CRUD permissions but not MANAGE_USERS', () => {
      expect(hasPermission(UserRole.Editor, Permissions.READ)).toBe(true);
      expect(hasPermission(UserRole.Editor, Permissions.CREATE)).toBe(true);
      expect(hasPermission(UserRole.Editor, Permissions.UPDATE)).toBe(true);
      expect(hasPermission(UserRole.Editor, Permissions.DELETE)).toBe(true);
      expect(hasPermission(UserRole.Editor, Permissions.MANAGE_USERS)).toBe(false);
    });
  });

  describe('Admin Role', () => {
    it('should have all permissions', () => {
      expect(hasPermission(UserRole.Admin, Permissions.READ)).toBe(true);
      expect(hasPermission(UserRole.Admin, Permissions.CREATE)).toBe(true);
      expect(hasPermission(UserRole.Admin, Permissions.UPDATE)).toBe(true);
      expect(hasPermission(UserRole.Admin, Permissions.DELETE)).toBe(true);
      expect(hasPermission(UserRole.Admin, Permissions.MANAGE_USERS)).toBe(true);
    });
  });
});
