import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth';
import {
  findSessionById,
  updateSession,
  deleteSession,
} from '@/server/repositories/sessionRepository';

type RouteParams = { params: Promise<{ id: string; sessionId: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuth(request, async () => {
    const { id: eventId, sessionId } = await params;
    const session = await findSessionById(eventId, sessionId);

    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    return NextResponse.json(session);
  });
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  return withAuth(request, async () => {
    const { id: eventId, sessionId } = await params;
    const body = await request.json();
    const session = await updateSession(eventId, sessionId, body);

    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    return NextResponse.json(session);
  });
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  return withAuth(request, async () => {
    const { id: eventId, sessionId } = await params;
    const deleted = await deleteSession(eventId, sessionId);

    if (!deleted) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  });
}
