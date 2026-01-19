import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth';
import { findAllEvents, createEvent } from '@/server/repositories/eventRepository';

export async function GET(request: NextRequest) {
  return withAuth(request, async () => {
    const events = await findAllEvents();
    return NextResponse.json(events);
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async () => {
    const body = await request.json();

    if (!body.name || !body.date) {
      return NextResponse.json(
        { error: 'Name and date are required' },
        { status: 400 }
      );
    }

    const event = await createEvent(body);
    return NextResponse.json(event, { status: 201 });
  });
}
