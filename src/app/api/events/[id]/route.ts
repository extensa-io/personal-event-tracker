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
    let event = await updateEvent(id, body);

    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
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
