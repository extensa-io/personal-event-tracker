import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { createStatsShare, listStatsShares, revokeStatsShare, validateStatsScope } from '@/lib/statsSharing';

export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async context => {
    if (context.source !== 'session' || !context.userId) return NextResponse.json({ error: 'User session required' }, { status: 403 });
    return NextResponse.json(await listStatsShares(context.userId), { headers: { 'Cache-Control': 'no-store' } });
  });
}
export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async context => {
    if (context.source !== 'session' || !context.userId) return NextResponse.json({ error: 'User session required' }, { status: 403 });
    const origin = request.headers.get('origin');
    if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: 'Cross-origin request refused' }, { status: 403 });
    let scope;
    try { scope = await validateStatsScope(await request.json()); } catch { return NextResponse.json({ error: 'Invalid fiscal year, quarter or presenter' }, { status: 400 }); }
    const share = await createStatsShare(scope, context.userId);
    return NextResponse.json({ token: share.token, path: `/shared/stats/${share.token}` }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
export async function DELETE(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async context => {
    if (context.source !== 'session' || !context.userId) return NextResponse.json({ error: 'User session required' }, { status: 403 });
    const origin = request.headers.get('origin');
    if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: 'Cross-origin request refused' }, { status: 403 });
    const body = await request.json();
    if (typeof body.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) return NextResponse.json({ error: 'Invalid link' }, { status: 400 });
    const result = await revokeStatsShare(body.token, context.userId);
    return NextResponse.json({ revoked: result.matchedCount === 1 }, { status: result.matchedCount ? 200 : 404 });
  });
}
