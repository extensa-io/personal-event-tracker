import { NextRequest } from 'next/server';
import { createHash, randomBytes } from 'crypto';
import { getDb } from '@/lib/db';

export async function createTestApiKey(): Promise<string> {
  const db = await getDb();
  const key = randomBytes(32).toString('hex');
  const keyHash = createHash('sha256').update(key).digest('hex');

  await db.collection('apiKeys').insertOne({
    name: 'test-key',
    keyHash,
    createdAt: new Date(),
    isActive: true,
  });

  return key;
}

export function createMockRequest(
  url: string,
  options: {
    method?: string;
    body?: object;
    headers?: Record<string, string>;
  } = {}
): NextRequest {
  const { method = 'GET', body, headers = {} } = options;

  const requestInit = {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  };

  return new NextRequest(new URL(url, 'http://localhost:3000'), requestInit);
}

export function authHeader(apiKey: string): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}` };
}

const TEST_PRESENTATIONS = [
  'MongoDB Overview',
  'Data Modeling and Schema Design Patterns for MongoDB',
  'Vector Search: Beginner to Pro',
];

export async function seedTestPresentations(): Promise<void> {
  const db = await getDb();
  for (const name of TEST_PRESENTATIONS) {
    await db.collection('presentations').updateOne(
      { name },
      {
        $setOnInsert: {
          name,
          isActive: true,
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );
  }
}

const TEST_PRESENTERS: { name: string; role: string }[] = [
  { name: 'Néstor Daza', role: 'Developer Advocate' },
  { name: 'Diana Esteves', role: 'Solutions Architect' },
  { name: 'Hubert Nguyen', role: 'Developer Advocate' },
];

export async function seedTestPresenters(): Promise<void> {
  const db = await getDb();
  for (const { name, role } of TEST_PRESENTERS) {
    await db.collection('presenters').updateOne(
      { name },
      {
        $setOnInsert: {
          name,
          role,
          isActive: true,
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );
  }
}
