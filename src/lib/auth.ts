import { createHash, randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from './db';
import { IApiKey } from '@/server/models/apiKey';
import { UserRole } from '@/server/models/user';
import { Permission, hasPermission } from './permissions';
import { auth } from '@/auth';
import { CanonicalProjectionUnavailable } from '@/lib/attendees/authority';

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

export interface AuthContext {
  source: 'session' | 'apikey';
  role: UserRole;
  userId?: string;
}

export async function withAuthorization(
  request: NextRequest,
  requiredPermission: Permission,
  handler: (context: AuthContext) => Promise<NextResponse>
): Promise<NextResponse> {
  const run = async (context: AuthContext) => {
    try { return await handler(context); }
    catch (error) {
      if (error instanceof CanonicalProjectionUnavailable) return NextResponse.json(
        { error: error.message, code: 'CANONICAL_PROJECTION_UNAVAILABLE' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      throw error;
    }
  };
  // Try API key authentication first
  const authHeader = request.headers.get('authorization');

  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const apiKey = await validateApiKey(token);

    if (apiKey) {
      // API keys have editor permissions (backward compatible)
      const context: AuthContext = {
        source: 'apikey',
        role: UserRole.Editor
      };

      if (hasPermission(context.role, requiredPermission)) {
        return run(context);
      }

      return NextResponse.json(
        { error: 'Insufficient permissions' },
        { status: 403 }
      );
    }
  }

  // Fall back to session authentication
  const session = await auth();

  if (!session?.user) {
    return NextResponse.json(
      { error: 'Authentication required' },
      { status: 401 }
    );
  }

  const context: AuthContext = {
    source: 'session',
    role: session.user.role,
    userId: session.user.id
  };

  // Check if user has required permission
  if (!hasPermission(context.role, requiredPermission)) {
    return NextResponse.json(
      { error: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  return run(context);
}

// Keep withAuth for backward compatibility (maps to editor permissions)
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
