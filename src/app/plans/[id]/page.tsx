import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getPlanById, getEventsForPlan, getOrCreateReportToken, getUnassignedEvents, getCanonicalPlanView } from '@/lib/plans';
import { PlanAttendeeTable, PlanAttendeeRow } from '@/components/PlanAttendeeTable';
import { PlanEventManager, PlanEventOption } from '@/components/PlanEventManager';
import { canonicalAuthorityEnabled } from '@/lib/attendees/authority';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function PlanDetailPage({ params }: PageProps) {
  const { id } = await params;
  const canonical = canonicalAuthorityEnabled() ? await getCanonicalPlanView(id) : null;
  const plan = canonical?.plan ?? await getPlanById(id);
  if (!plan) notFound();

  const [events, reportToken, headersList, unassignedEvents] = await Promise.all([
    canonical ? Promise.resolve(canonical.events) : getEventsForPlan(plan),
    getOrCreateReportToken(id),
    headers(),
    getUnassignedEvents(),
  ]);
  const host = headersList.get('host') ?? '';
  const proto = headersList.get('x-forwarded-proto') ?? 'https';
  const baseUrl = `${proto}://${host}`;
  const fullReportUrl = `${baseUrl}/api/plans/${id}/report/full?token=${reportToken}`;
  const eventById = new Map(events.map(e => [e._id!.toString(), e]));

  const toEventOption = (e: typeof events[number]): PlanEventOption => ({
    _id: e._id!.toString(),
    name: e.name,
    status: e.status,
    period: e.period,
    location: { virtual: e.location.virtual, city: e.location.city, country: e.location.country },
    totalAttendees: e.report?.attendees?.total ?? e.eventAttendees?.length ?? 0,
    badgedAttendees: e.report?.attendees?.badgedAttendees ?? 0,
    badgesByAttendees: e.report?.attendees?.badgesByAttendees ?? 0,
    totalBadges: e.report?.attendees?.totalBadges ?? 0,
  });

  const assignedEventOptions = events.map(toEventOption);
  const unassignedEventOptions = unassignedEvents.map(toEventOption);

  const planAttendees: PlanAttendeeRow[] = (plan.planAttendees || []).map(a => ({
    name: a.name,
    email: a.email,
    events: a.eventIds.map(eid => {
      const ev = eventById.get(eid.toString());
      return { name: ev?.name ?? '?', virtual: ev?.location.virtual ?? false };
    }),
    badges: a.badges,
    score: a.score,
    hybrid: a.hybrid,
  }));

  return (
    <>
      <div className="mb-6">
        <Link
          href="/plans"
          className="inline-flex items-center gap-2 text-sm text-mongodb-slate hover:text-mongodb-forest transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to plans
        </Link>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        {/* Header */}
        <div className="bg-mongodb-evergreen px-4 sm:px-8 py-5 sm:py-6">
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-2xl sm:text-3xl font-bold text-white">{plan.name}</h1>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
              <a
                href={`/api/plans/${id}/report`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2 bg-mongodb-green/20 text-mongodb-mint text-sm font-medium rounded-lg hover:bg-mongodb-green/30 transition-colors"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
                </svg>
                <span className="whitespace-nowrap">Export (public)</span>
              </a>
              <a
                href={fullReportUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2 bg-mongodb-green text-mongodb-evergreen text-sm font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
                </svg>
                <span className="whitespace-nowrap">Export + Attendees</span>
              </a>
            </div>
          </div>
        </div>

        <div className="divide-y divide-gray-100">
          {/* Consolidated stats */}
          {planAttendees.length > 0 && (() => {
            const badged      = planAttendees.filter(a => a.badges?.length > 0).length;
            const totalBadges = canonical?.metrics.totalBadges ?? events.reduce((s, e) => s + (e.report?.attendees?.totalBadges ?? 0), 0);
            const badgesFromAttendees = canonical?.metrics.badgesByAttendees ?? events.reduce((s, e) => s + (e.report?.attendees?.badgesByAttendees ?? 0), 0);
            const hybrid      = planAttendees.filter(a => a.hybrid).length;
            const inPerson    = planAttendees.filter(a => a.events.some(e => !e.virtual)).length;
            const multiEvent  = planAttendees.filter(a => a.events.length > 1).length;
            const stats = [
              { label: 'Unique attendees',   value: planAttendees.length },
              { label: 'Badged (unique)',     value: badged },
              { label: 'Badges (attendees)', value: badgesFromAttendees },
              { label: 'Badges',              value: totalBadges },
              { label: 'In-person',          value: inPerson },
              { label: 'Hybrid',             value: hybrid },
              { label: 'Multi-event',        value: multiEvent },
            ];
            return (
              <div className="px-4 sm:px-8 py-4 sm:py-6">
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-3">
                  {stats.map(s => (
                    <div key={s.label} className="bg-mongodb-mint/30 rounded-lg px-4 py-3 text-center">
                      <p className="text-2xl font-bold text-mongodb-evergreen">{s.value}</p>
                      <p className="text-xs text-mongodb-slate mt-0.5">{s.label}</p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Events */}
          <PlanEventManager
            planId={id}
            assignedEvents={assignedEventOptions}
            unassignedEvents={unassignedEventOptions}
          />

          {/* Attendee list */}
          <div className="py-6">
            {planAttendees.length === 0 ? (
              <p className="px-8 text-sm text-mongodb-slate">No attendees yet. Import attendees to events in this plan.</p>
            ) : (
              <PlanAttendeeTable attendees={planAttendees} />
            )}
          </div>
        </div>
      </div>
    </>
  );
}
