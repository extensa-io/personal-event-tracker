import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth';
import {
  findSessionsByEventId,
  createSession,
} from '@/server/repositories/sessionRepository';
import { findEventById } from '@/server/repositories/eventRepository';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuth(request, async () => {
    const { id: eventId } = await params;

    const event = await findEventById(eventId);
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const sessions = await findSessionsByEventId(eventId);
    return NextResponse.json(sessions);
  });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  return withAuth(request, async () => {
    const { id: eventId } = await params;
    const body = await request.json();

    const event = await findEventById(eventId);
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    if (!body.name) {
      return NextResponse.json(
        { error: 'Session name is required' },
        { status: 400 }
      );
    }

    const session = await createSession(eventId, body);
    return NextResponse.json(session, { status: 201 });
  });
}
