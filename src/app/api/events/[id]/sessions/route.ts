import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findSessionsByEventId } from '@/server/repositories/sessionRepository';
import { findEventById } from '@/server/repositories/eventRepository';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.READ, async () => {
    const { id: eventId } = await params;

    const event = await findEventById(eventId);
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const sessions = await findSessionsByEventId(eventId);
    return NextResponse.json(sessions);
  });
}
