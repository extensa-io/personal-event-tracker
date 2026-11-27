import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { MongoClient, Db } from 'mongodb';
import { beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { DB_NAME } from '@/lib/db';

// Mock next-auth to avoid Next.js server dependency
vi.mock('../src/auth', () => ({
  auth: vi.fn(() => Promise.resolve(null)),
  signIn: vi.fn(),
  signOut: vi.fn(),
  handlers: {},
}));

let mongod: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;

beforeAll(async () => {
  // Transactions used by canonical identity reconciliation require a replica set.
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const uri = mongod.getUri();
  process.env.MONGODB_URI = uri;

  client = new MongoClient(uri);
  await client.connect();
  db = client.db(DB_NAME);
});

beforeEach(async () => {
  const collections = await db.listCollections().toArray();
  for (const collection of collections) {
    await db.collection(collection.name).deleteMany({});
  }
});

afterAll(async () => {
  if (client) await client.close();
  if (mongod) await mongod.stop();
});

export { db };
