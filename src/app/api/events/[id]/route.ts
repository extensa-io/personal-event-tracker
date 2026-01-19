import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth';
import {
  findEventById,
  updateEvent,
  deleteEvent,
} from '@/server/repositories/eventRepository';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuth(request, async () => {
    const { id } = await params;
    const event = await findEventById(id);

    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    return NextResponse.json(event);
  });
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  return withAuth(request, async () => {
    const { id } = await params;
    const body = await request.json();
    const event = await updateEvent(id, body);

    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    return NextResponse.json(event);
  });
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  return withAuth(request, async () => {
    const { id } = await params;
    const deleted = await deleteEvent(id);

    if (!deleted) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  });
}
