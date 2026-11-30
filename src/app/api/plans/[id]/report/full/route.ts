import { NextRequest, NextResponse } from 'next/server';
import { getPlanById, getEventsForPlan, getCanonicalPlanView } from '@/lib/plans';
import { buildReportHtml, participation } from '@/lib/plan-report';
import { computePlanCompletion } from '@/lib/plan-completion';
import { applyPresenterFilter, aggregateBadges, aggregateAttendees, collectQuotes, computeScopeStats, scopedEventsFromSnapshot } from '@/lib/report-scope';
import { canonicalAuthorityEnabled } from '@/lib/attendees/authority';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  // A share token alone must not expose attendee emails and full surnames.
  return withAuthorization(request, Permissions.READ, async () => {
  const { id } = await params;
  const token = request.nextUrl.searchParams.get('token');
  if (!token) return new NextResponse('Forbidden', { status: 403 });

  const view = canonicalAuthorityEnabled() ? await getCanonicalPlanView(id) : null;
  const plan = view?.plan ?? await getPlanById(id);
  if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
  if (!plan.reportToken || plan.reportToken !== token) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const scopedEvents = view ? scopedEventsFromSnapshot(view.snapshot) : await applyPresenterFilter(await getEventsForPlan(plan), undefined);
  const events = scopedEvents;
  const planAttendees = canonicalAuthorityEnabled() ? await aggregateAttendees(scopedEvents) : plan.planAttendees || [];
  const canonical = scopedEvents[0]?.canonicalSnapshot?.metrics ?? null;
  const totalBadgesFromReports = canonical?.totalBadges ?? computeScopeStats(scopedEvents, planAttendees).totalBadges;
  const uniqueBadgedCount = canonical?.uniqueEarners ?? new Set(events.flatMap(e => (e.badgedUsers ?? []).flatMap(u => u.emails.map(email => email.toLowerCase())))).size;

  const eventRows = events.map(e => ({
    name:      e.name,
    date:      e.period.date,
    location:  e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`,
    status:    e.status,
    attendees: canonicalAuthorityEnabled() ? e.report?.attendees?.total ?? 0 : e.eventAttendees?.length ?? 0,
    badged:    canonicalAuthorityEnabled() ? e.report?.attendees?.badgedAttendees ?? 0 : e.badgedUsers?.length ?? 0,
    badges:    e.report?.attendees?.totalBadges ?? 0,
  }));

  const eventById = new Map(events.map(e => [e._id!.toString(), e]));

  const attendeeRows = planAttendees
    .slice()
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map(a => {
      const evs = a.eventIds.map(eid => {
        const ev = eventById.get(eid.toString());
        return { virtual: ev?.location.virtual ?? false };
      });
      return {
        name:          a.name,
        email:         a.email || '',
        participation: participation(evs),
        eventCount:    a.eventIds.length,
        badges:        a.badges.length,
        score:         a.score,
        hybrid:        a.hybrid,
      };
    });

  const badges = await aggregateBadges(scopedEvents, planAttendees);

  const generatedAt = new Date().toLocaleString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });

  const html = buildReportHtml(plan.name, generatedAt, totalBadgesFromReports, uniqueBadgedCount, eventRows, attendeeRows, true, badges, collectQuotes(events), computePlanCompletion(events, planAttendees));

  return new NextResponse(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
  });
}
