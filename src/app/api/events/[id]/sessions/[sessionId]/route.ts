import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import {
  findSessionById,
  updateSession,
  deleteSession,
} from '@/server/repositories/sessionRepository';
import { syncEventBadges } from '@/lib/badgeSync';
import { recalculatePlansForEvent } from '@/lib/plans';

type RouteParams = { params: Promise<{ id: string; sessionId: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.READ, async () => {
    const { id: eventId, sessionId } = await params;
    const session = await findSessionById(eventId, sessionId);

    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    return NextResponse.json(session);
  });
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { id: eventId, sessionId } = await params;
    const body = await request.json();
    if (body.handsOn !== undefined && typeof body.handsOn !== 'boolean') return NextResponse.json({ error: 'Session handsOn must be a boolean' }, { status: 400 });
    const session = await updateSession(eventId, sessionId, body);

    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    // Bubble up: re-sync badges for the parent event, then cascade to plans
    await syncEventBadges(eventId);

    return NextResponse.json(session);
  });
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.DELETE, async () => {
    const { id: eventId, sessionId } = await params;
    const deleted = await deleteSession(eventId, sessionId);

    if (!deleted) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    // Bubble up: re-sync badges after session removed, then cascade to plans
    await syncEventBadges(eventId);
    // If syncEventBadges returns null (no badge links left), still cascade plans
    await recalculatePlansForEvent(eventId);

    return NextResponse.json({ success: true });
  });
}
