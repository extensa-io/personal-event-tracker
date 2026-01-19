import { createHash, randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from './db';
import { IApiKey } from '@/server/models/apiKey';

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function generateApiKey(): { key: string; hash: string } {
  const key = randomBytes(32).toString('hex');
  const hash = hashApiKey(key);
  return { key, hash };
}

export async function validateApiKey(key: string): Promise<IApiKey | null> {
  const db = await getDb();
  const hash = hashApiKey(key);

  const apiKey = await db.collection<IApiKey>('apiKeys').findOneAndUpdate(
    { keyHash: hash, isActive: true },
    { $set: { lastUsedAt: new Date() } },
    { returnDocument: 'after' }
  );

  return apiKey;
}

export async function withAuth(
  request: NextRequest,
  handler: () => Promise<NextResponse>
): Promise<NextResponse> {
  const authHeader = request.headers.get('authorization');

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return NextResponse.json(
      { error: 'Missing or invalid Authorization header' },
      { status: 401 }
    );
  }

  const token = authHeader.substring(7);
  const apiKey = await validateApiKey(token);

  if (!apiKey) {
    return NextResponse.json(
      { error: 'Invalid API key' },
      { status: 401 }
    );
  }

  return handler();
}

export async function createApiKey(name: string): Promise<{ key: string; id: string }> {
  const db = await getDb();
  const { key, hash } = generateApiKey();

  const result = await db.collection<IApiKey>('apiKeys').insertOne({
    name,
    keyHash: hash,
    createdAt: new Date(),
    isActive: true,
  });

  return { key, id: result.insertedId.toString() };
}
