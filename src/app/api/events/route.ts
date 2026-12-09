import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findAllEvents, createEvent } from '@/server/repositories/eventRepository';
import { findPresentationByName } from '@/server/repositories/presentationRepository';
import { findPresenterNames } from '@/server/repositories/presenterRepository';
import { EventType, EventStatus, PresenterRole, Region } from '@/server/models/enums';
import { getCurrentPeriod } from '@/lib/fiscal-year';
import { canonicalAuthorityEnabled } from '@/lib/attendees/authority';
import { syncEventBadges } from '@/lib/badgeSync';
import { findEventById } from '@/server/repositories/eventRepository';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';

export async function GET(request: NextRequest) {
  return withAuthorization(request, Permissions.READ, async () => {
    const events = await findAllEvents();
    return NextResponse.json(events);
  });
}

export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.CREATE, async () => {
    const body = await request.json();

    if (!body.name || !body.period?.date) {
      return NextResponse.json(
        { error: 'Name and period.date are required' },
        { status: 400 }
      );
    }

    if (!body.type) {
      return NextResponse.json(
        { error: 'Event type is required' },
        { status: 400 }
      );
    }

    const validTypes = Object.values(EventType);
    if (!validTypes.includes(body.type)) {
      return NextResponse.json(
        { error: `Invalid event type. Valid values: ${validTypes.join(', ')}` },
        { status: 400 }
      );
    }

    if (!body.status) {
      return NextResponse.json(
        { error: 'Event status is required' },
        { status: 400 }
      );
    }

    const validStatuses = Object.values(EventStatus);
    if (!validStatuses.includes(body.status)) {
      return NextResponse.json(
        { error: `Invalid event status. Valid values: ${validStatuses.join(', ')}` },
        { status: 400 }
      );
    }

    if (!body.location?.region) {
      return NextResponse.json(
        { error: 'Location region is required' },
        { status: 400 }
      );
    }

    const validRegions = Object.values(Region);
    if (!validRegions.includes(body.location.region)) {
      return NextResponse.json(
        { error: `Invalid region. Valid values: ${validRegions.join(', ')}` },
        { status: 400 }
      );
    }

    if (!body.sessions || !Array.isArray(body.sessions) || body.sessions.length === 0) {
      return NextResponse.json(
        { error: 'At least one session is required' },
        { status: 400 }
      );
    }

    const validNames = [...(await findPresenterNames())];
    const validRoles = Object.values(PresenterRole) as string[];

    const processedSessions = [];
    for (let i = 0; i < body.sessions.length; i++) {
      const session = body.sessions[i];
      if (session.handsOn !== undefined && typeof session.handsOn !== 'boolean') return NextResponse.json({ error: `Session ${i + 1}: handsOn must be a boolean` }, { status: 400 });

      if (!session.presentationName) {
        return NextResponse.json(
          { error: `Session ${i + 1}: Presentation name is required` },
          { status: 400 }
        );
      }

      if (!session.presenter?.name || !session.presenter?.role) {
        return NextResponse.json(
          { error: `Session ${i + 1}: Presenter name and role are required` },
          { status: 400 }
        );
      }

      if (!validNames.includes(session.presenter.name)) {
        return NextResponse.json(
          { error: `Session ${i + 1}: Invalid presenter name. Valid values: ${validNames.join(', ')}` },
          { status: 400 }
        );
      }

      if (!validRoles.includes(session.presenter.role)) {
        return NextResponse.json(
          { error: `Session ${i + 1}: Invalid presenter role. Valid values: ${validRoles.join(', ')}` },
          { status: 400 }
        );
      }

      const presentation = await findPresentationByName(session.presentationName);
      if (!presentation) {
        return NextResponse.json(
          { error: `Session ${i + 1}: Invalid presentation name. Must be a valid presentation from the presentations list.` },
          { status: 400 }
        );
      }

      processedSessions.push({
        _id: new ObjectId(),
        handsOn: session.handsOn === true,
        presentation: {
          _id: presentation._id,
          name: presentation.name,
        },
        presenter: {
          name: session.presenter.name,
          role: session.presenter.role,
        },
        link: session.link || '',
        badges: session.badges || [],
      });
    }

    const currentPeriod = getCurrentPeriod();
    const eventData = {
      ...body,
      period: {
        ...body.period,
        fiscalYear: body.period.fiscalYear || currentPeriod.fiscalYear,
        quarter: body.period.quarter || currentPeriod.quarter,
      },
      sessions: processedSessions,
    };

    if (canonicalAuthorityEnabled()) {
      delete eventData.badgedUsers;
      eventData.attendeeListSource = 'no-roster';
      eventData.attendeeListImported = false;
      eventData.eventAttendees = [];
      eventData.report = { ...eventData.report, attendees: {
        total: resolveAttendeeTotal({ virtual: !!eventData.location?.virtual, hasZoomStats: false, eventAttendees: [], badgedAttendees: 0,
          currentTotal: eventData.report?.attendees?.total, totalIsManual: eventData.report?.attendees?.totalIsManual }),
        ...(eventData.report?.attendees?.totalIsManual ? { totalIsManual: true } : {}), totalBadges: 0, badgedAttendees: 0, badgesByAttendees: 0,
      } };
    }
    const event = await createEvent(eventData);
    if (canonicalAuthorityEnabled()) {
      await syncEventBadges(String(event._id), { strict: true });
      return NextResponse.json(await findEventById(String(event._id)), { status: 201 });
    }
    return NextResponse.json(event, { status: 201 });
  });
}
