import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findEventById, updateEvent } from '@/server/repositories/eventRepository';
import { getBadgeStatsByUrls } from '@/server/repositories/skillsRepository';
import { recalculatePlansForEvent } from '@/lib/plans';
import { recalculateEngagementFromBadges, countBadgesFromAttendees } from '@/server/repositories/attendeeRepository';

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { id } = await params;
    const event = await findEventById(id);

    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const badgeLinks: { name: string; link: string }[] = [];
    for (const session of event.sessions || []) {
      for (const badge of session.badges || []) {
        if (badge.link) {
          badgeLinks.push({ name: badge.name, link: badge.link });
        }
      }
    }

    if (badgeLinks.length === 0) {
      return NextResponse.json({ error: 'No badge links found in sessions' }, { status: 400 });
    }

    const { badges: updatedBadges, badgedUsers } = await getBadgeStatsByUrls(badgeLinks);

    const badgeLookup = new Map(updatedBadges.map(b => [b.link, { totalEarned: b.totalEarned, name: b.name }]));

    const updatedSessions = event.sessions.map(session => ({
      ...session,
      badges: (session.badges || []).map(badge => {
        const updated = badge.link ? badgeLookup.get(badge.link) : undefined;
        return {
          ...badge,
          ...(updated ? { name: updated.name, totalEarned: updated.totalEarned } : {}),
        };
      }),
    }));

    const totalBadges = updatedSessions.reduce((sum, session) =>
      sum + (session.badges || []).reduce((bSum, b) => bSum + (b.totalEarned || 0), 0), 0
    );

    // For in-person events, recalculate engagement based on badge ownership
    let updatedEventAttendees = event.eventAttendees;
    if (!event.zoomStats && event.eventAttendees?.length) {
      updatedEventAttendees = await recalculateEngagementFromBadges(event.eventAttendees, badgedUsers);
    }

    // badged count = attendees who earned a badge (intersection), not all badge earners
    const badgedCount = updatedEventAttendees?.length
      ? updatedEventAttendees.filter(a => a.engagement === 'premium').length
      : badgedUsers.length;

    const badgesFromAttendees = await countBadgesFromAttendees(event.eventAttendees ?? [], badgedUsers);

    await updateEvent(id, {
      sessions: updatedSessions,
      badgedUsers,
      ...(updatedEventAttendees !== event.eventAttendees ? { eventAttendees: updatedEventAttendees } : {}),
      report: {
        ...event.report,
        attendees: {
          ...event.report?.attendees,
          badged: badgedCount,
          badges: totalBadges,
          badgesFromAttendees,
        },
      },
    } as never);

    await recalculatePlansForEvent(id);

    return NextResponse.json({
      badgedUsers: badgedUsers.length,
      totalBadges,
      sessions: updatedSessions,
      badgedUsersList: badgedUsers,
    });
  });
}
