import { NextRequest, NextResponse } from 'next/server';
import { getPlanById, getEventsForPlan } from '@/lib/plans';
import { buildReportHtml, participation } from '@/lib/plan-report';
import { computePlanCompletion } from '@/lib/plan-completion';
import { applyPresenterFilter, aggregateBadges, collectQuotes } from '@/lib/report-scope';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const token = request.nextUrl.searchParams.get('token');
  if (!token) return new NextResponse('Forbidden', { status: 403 });

  const plan = await getPlanById(id);
  if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
  if (!plan.reportToken || plan.reportToken !== token) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const events = await getEventsForPlan(plan);

  const totalBadgesFromReports = events.reduce((s, e) => s + (e.report?.attendees?.totalBadges ?? 0), 0);
  const uniqueBadgedEmails = new Set(events.flatMap(e => (e.badgedUsers ?? []).flatMap(u => u.emails.map(email => email.toLowerCase()))));

  const eventRows = events.map(e => ({
    name:      e.name,
    date:      e.period.date,
    location:  e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`,
    status:    e.status,
    attendees: e.eventAttendees?.length ?? 0,
    badged:    e.badgedUsers?.length ?? 0,
    badges:    e.report?.attendees?.totalBadges ?? 0,
  }));

  const eventById = new Map(events.map(e => [e._id!.toString(), e]));

  const attendeeRows = (plan.planAttendees || [])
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

  const scopedEvents = await applyPresenterFilter(events, undefined);
  const badges = await aggregateBadges(scopedEvents, plan.planAttendees || []);

  const generatedAt = new Date().toLocaleString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });

  const html = buildReportHtml(plan.name, generatedAt, totalBadgesFromReports, uniqueBadgedEmails.size, eventRows, attendeeRows, true, badges, collectQuotes(events), computePlanCompletion(events, plan.planAttendees || []));

  return new NextResponse(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
