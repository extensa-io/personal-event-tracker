import { NextRequest, NextResponse } from 'next/server';
import { findStatsShare, sharedStatsCsv } from '@/lib/statsSharing';
import { CanonicalProjectionUnavailable } from '@/lib/attendees/authority';
export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const share = await findStatsShare((await params).token);
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
  if (!share) return NextResponse.json({ error: 'Report unavailable' }, { status: 404, headers });
  try {
    return new NextResponse(await sharedStatsCsv(share), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="event-statistics.csv"' } });
  } catch (error) {
    if (error instanceof CanonicalProjectionUnavailable) return NextResponse.json({ error: 'Statistics are awaiting an update. Try again later.' }, { status: 503, headers });
    return NextResponse.json({ error: 'Report temporarily unavailable' }, { status: 503, headers });
  }
}
