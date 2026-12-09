import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import {
  findEventById,
  updateEvent,
  deleteEvent,
} from '@/server/repositories/eventRepository';
import { recalculateEngagementFromBadges, countBadgesFromAttendees } from '@/server/repositories/attendeeRepository';
import { recalculatePlansForEvent } from '@/lib/plans';
import { canonicalAuthorityEnabled } from '@/lib/attendees/authority';
import { syncEventBadges } from '@/lib/badgeSync';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';
import { findRawEventById } from '@/server/repositories/eventRepository';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.READ, async () => {
    const { id } = await params;
    const event = await findEventById(id);

    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    return NextResponse.json(event);
  });
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { id } = await params;
    const body = await request.json();
    if (Array.isArray(body.sessions) && body.sessions.some((session: { handsOn?: unknown }) => session.handsOn !== undefined && typeof session.handsOn !== 'boolean')) return NextResponse.json({ error: 'Session handsOn must be a boolean' }, { status: 400 });
    const current = await findRawEventById(id);
    if (!current) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    if (canonicalAuthorityEnabled()) {
      // Never accept caller-owned badge counts or legacy earner projections.
      delete body.badgedUsers;
      if (body.report) body.report.attendees = current.report.attendees;
    }
    if (body.report?.attendees) {
      body.report.attendees.total = resolveAttendeeTotal({ virtual: body.location?.virtual ?? current.location?.virtual,
        hasZoomStats: !!(body.zoomStats ?? current.zoomStats), eventAttendees: body.eventAttendees ?? current.eventAttendees ?? [],
        badgedAttendees: current.report?.attendees?.badgedAttendees ?? 0, currentTotal: current.report?.attendees?.total,
        totalIsManual: current.report?.attendees?.totalIsManual });
      if (current.report?.attendees?.totalIsManual) body.report.attendees.totalIsManual = true;
    }
    let event = await updateEvent(id, body);

    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    if (canonicalAuthorityEnabled()) {
      await syncEventBadges(id, { strict: true });
      return NextResponse.json(await findEventById(id));
    }

    // When badgedUsers changes, recalculate engagement levels
    if ('badgedUsers' in body && event.eventAttendees?.length) {
      const badgedUsers = event.badgedUsers ?? [];
      const assignments = event.badgeEarnerAssignments ?? [];
      const updatedAttendees = await recalculateEngagementFromBadges(event.eventAttendees, badgedUsers, assignments);
      const badgedAttendees = updatedAttendees.filter(a => a.engagement === 'premium').length;
      const badgesByAttendees = await countBadgesFromAttendees(event.eventAttendees ?? [], event.badgedUsers ?? [], assignments);
      event = await updateEvent(id, {
        eventAttendees: updatedAttendees,
        report: {
          ...event.report,
          attendees: {
            ...event.report?.attendees,
            badgedAttendees,
            badgesByAttendees,
          },
        },
      } as Parameters<typeof updateEvent>[1]) ?? event;
    }

    // Always cascade to plans on any event update
    await recalculatePlansForEvent(id);

    return NextResponse.json(event);
  });
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.DELETE, async () => {
    const { id } = await params;
    const deleted = await deleteEvent(id);

    if (!deleted) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  });
}
