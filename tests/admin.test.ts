import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, Db } from 'mongodb';
import { UserRole } from '../src/server/models/user';
import { createUser, getAllUsers, updateUserRole } from '../src/server/repositories/userRepository';

let mongoServer: MongoMemoryServer;
let client: MongoClient;
let db: Db;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();
  client = new MongoClient(uri);
  await client.connect();
  db = client.db('test');

  // Mock getDb for repositories
  const dbModule = await import('../src/lib/db');
  dbModule.getDb = async () => db;
});

afterAll(async () => {
  await client.close();
  await mongoServer.stop();
});

beforeEach(async () => {
  await db.collection('users').deleteMany({});
});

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
