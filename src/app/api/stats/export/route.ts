import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { validateStatsScope, statsCsv } from '@/lib/statsSharing';
import { getEventStats } from '@/lib/stats';
export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async () => {
    let scope;
    try { scope = await validateStatsScope(Object.fromEntries(request.nextUrl.searchParams)); } catch { return NextResponse.json({ error: 'Invalid stats filters' }, { status: 400 }); }
    return new NextResponse(statsCsv(await getEventStats(scope.fy, scope.quarter, scope.presenter), scope), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="event-statistics.csv"', 'Cache-Control': 'no-store' } });
  });
}
