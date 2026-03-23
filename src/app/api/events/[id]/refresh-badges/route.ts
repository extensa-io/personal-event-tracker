import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { syncEventBadges } from '@/lib/badgeSync';

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { id } = await params;
    const result = await syncEventBadges(id);

    if (!result) {
      return NextResponse.json({ error: 'Event not found or no badge links in sessions' }, { status: 400 });
    }

    return NextResponse.json(result);
  });
}
