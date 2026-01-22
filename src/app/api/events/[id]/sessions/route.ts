import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth';
import {
  findSessionsByEventId,
  createSession,
} from '@/server/repositories/sessionRepository';
import { findEventById } from '@/server/repositories/eventRepository';
import { findPresentationByName } from '@/server/repositories/presentationRepository';
import { PresenterName, PresenterRole } from '@/server/models/enums';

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

    if (!body.presentationName) {
      return NextResponse.json(
        { error: 'Presentation name is required' },
        { status: 400 }
      );
    }

    if (!body.presenter?.name || !body.presenter?.role) {
      return NextResponse.json(
        { error: 'Presenter name and role are required' },
        { status: 400 }
      );
    }

    const validNames = Object.values(PresenterName);
    const validRoles = Object.values(PresenterRole);

    if (!validNames.includes(body.presenter.name)) {
      return NextResponse.json(
        { error: `Invalid presenter name. Valid values: ${validNames.join(', ')}` },
        { status: 400 }
      );
    }

    if (!validRoles.includes(body.presenter.role)) {
      return NextResponse.json(
        { error: `Invalid presenter role. Valid values: ${validRoles.join(', ')}` },
        { status: 400 }
      );
    }

    const presentation = await findPresentationByName(body.presentationName);
    if (!presentation) {
      return NextResponse.json(
        { error: 'Invalid presentation name. Must be a valid presentation from the presentations list.' },
        { status: 400 }
      );
    }

    const sessionData = {
      presentation: {
        _id: presentation._id,
        name: presentation.name,
      },
      presenter: {
        name: body.presenter.name,
        role: body.presenter.role,
      },
      link: body.link || '',
      badges: body.badges || [],
    };

    const session = await createSession(eventId, sessionData);
    return NextResponse.json(session, { status: 201 });
  });
}
