import { describe, it, expect } from 'vitest';
import { UserRole } from '../src/server/models/user';
import { createUser, getAllUsers, updateUserRole } from '../src/server/repositories/userRepository';
import { db } from './setup';

describe('Admin User Management', () => {
  it('should get all users', async () => {
    await createUser({
      email: 'viewer@mongodb.com',
      name: 'Viewer User',
      role: UserRole.Viewer,
      createdAt: new Date(),
      lastLoginAt: new Date()
    });

    await createUser({
      email: 'editor@mongodb.com',
      name: 'Editor User',
      role: UserRole.Editor,
      createdAt: new Date(),
      lastLoginAt: new Date()
    });

    const users = await getAllUsers();
    expect(users).toHaveLength(2);
  });

  it('should update user role', async () => {
    const user = await createUser({
      email: 'user@mongodb.com',
      name: 'Test User',
      role: UserRole.Viewer,
      createdAt: new Date(),
      lastLoginAt: new Date()
    });

    const updated = await updateUserRole(user._id.toString(), UserRole.Editor);
    expect(updated?.role).toBe(UserRole.Editor);
  });

  it('should return null for non-existent user', async () => {
    const result = await updateUserRole('000000000000000000000000', UserRole.Editor);
    expect(result).toBeNull();
  });
});
