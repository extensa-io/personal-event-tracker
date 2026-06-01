import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';
import { IAttendee } from '@/server/models/attendee';
import { IEnablementPlan, IPlanAttendee } from '@/server/models/enablementPlan';
import { ReportScope } from '@/server/models/report';

export async function resolveScopeToEvents(scope: ReportScope): Promise<WithId<IEvent>[]> {
  const db = await getDb();

  if (scope.type === 'period') {
    const filter: Record<string, unknown> = { 'period.fiscalYear': scope.fiscalYear };
    if (scope.quarter) filter['period.quarter'] = scope.quarter;
    return db.collection<IEvent>('events').find(filter).sort({ 'period.date': 1 }).toArray();
  }

  const planEventIds: ObjectId[] = [];
  if (scope.planIds.length > 0) {
    const plans = await db.collection<IEnablementPlan>('enablementPlans')
      .find({ _id: { $in: scope.planIds.map(id => new ObjectId(id)) } })
      .toArray();
    for (const plan of plans) {
      planEventIds.push(...plan.eventIds);
    }
  }

  const allIds = [...planEventIds, ...scope.eventIds.map(id => new ObjectId(id))];
  if (allIds.length === 0) return [];

  const seen = new Set<string>();
  const uniqueIds = allIds.filter(id => {
    const key = id.toString();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return db.collection<IEvent>('events')
    .find({ _id: { $in: uniqueIds } })
    .sort({ 'period.date': 1 })
    .toArray();
}

export type ScopedEvent = WithId<IEvent> & { sessionCount: number };

// Filter an event list and attach sessionCount per surviving event.
// Without a presenter: sessionCount = total sessions on the event.
// With a presenter: excludes events with no sessions by that presenter;
//   sessionCount = number of presenter-led sessions; rescopes per-event
//   badge stats and event.badgedUsers to only include badges from those
//   sessions. Attendees stay event-level because the data model has no
//   per-session attendance.
export async function applyPresenterFilter(
  events: WithId<IEvent>[],
  presenter: string | undefined
): Promise<ScopedEvent[]> {
  if (!presenter) {
    return events.map(e => ({ ...e, sessionCount: (e.sessions || []).length }));
  }

  const db = await getDb();
  const allAttendeeIdStrs = new Set<string>();
  for (const e of events) {
    for (const ea of (e.eventAttendees || [])) allAttendeeIdStrs.add(ea.attendeeId.toString());
  }
  const allAttendeeIds = [...allAttendeeIdStrs].map(id => new ObjectId(id));
  const attendeeDocs = allAttendeeIds.length > 0
    ? await db.collection<IAttendee>('attendees').find({ _id: { $in: allAttendeeIds } }).toArray()
    : [];
  const emailsById = new Map<string, string[]>(
    attendeeDocs.map(a => [a._id!.toString(), a.emails.map(e => e.toLowerCase())])
  );

  const result: ScopedEvent[] = [];
  for (const event of events) {
    const matchingSessions = (event.sessions || []).filter(s => s.presenter?.name === presenter);
    if (matchingSessions.length === 0) continue;

    const allowedBadgeNames = new Set<string>();
    let totalBadges = 0;
    for (const s of matchingSessions) {
      for (const b of (s.badges || [])) {
        if (b.name) allowedBadgeNames.add(b.name);
        totalBadges += b.totalEarned ?? 0;
      }
    }

    const rescopedBadgedUsers = (event.badgedUsers || [])
      .map(bu => ({ ...bu, badges: bu.badges.filter(b => allowedBadgeNames.has(b)) }))
      .filter(bu => bu.badges.length > 0);

    const badgedAttendeeIds = new Set<string>();
    let badgesByAttendees = 0;
    for (const ea of (event.eventAttendees || [])) {
      const emails = emailsById.get(ea.attendeeId.toString()) || [];
      const matched = rescopedBadgedUsers.filter(bu =>
        bu.emails.some(buEmail => emails.includes(buEmail.toLowerCase()))
      );
      if (matched.length > 0) {
        badgedAttendeeIds.add(ea.attendeeId.toString());
        badgesByAttendees += matched.reduce((sum, u) => sum + u.badges.length, 0);
      }
    }

    result.push({
      ...event,
      sessionCount: matchingSessions.length,
      badgedUsers: rescopedBadgedUsers,
      report: {
        ...event.report,
        attendees: {
          ...event.report?.attendees,
          totalBadges,
          badgedAttendees: badgedAttendeeIds.size,
          badgesByAttendees,
        },
      },
    });
  }

  return result;
}

// Cross-event attendee aggregation. Mirrors recalculatePlanAttendees in
// src/lib/plans.ts but operates on an arbitrary event set, so a person who
// shows up in two events counts once.
export async function aggregateAttendees(events: WithId<IEvent>[]): Promise<IPlanAttendee[]> {
  if (events.length === 0) return [];

  const db = await getDb();
  const eventIsVirtual = new Map(events.map(e => [e._id!.toString(), e.location.virtual]));

  const allAttendeeIdStrs = new Set<string>();
  for (const event of events) {
    for (const ea of (event.eventAttendees || [])) {
      allAttendeeIdStrs.add(ea.attendeeId.toString());
    }
  }

  const allAttendeeIds = [...allAttendeeIdStrs].map(id => new ObjectId(id));
  const attendeeDocs = allAttendeeIds.length > 0
    ? await db.collection<IAttendee>('attendees').find({ _id: { $in: allAttendeeIds } }).toArray()
    : [];

  const attendeeById = new Map(attendeeDocs.map(a => [a._id!.toString(), a]));

  const attendeeIdByEmail = new Map<string, string>();
  for (const a of attendeeDocs) {
    for (const email of a.emails) {
      attendeeIdByEmail.set(email.toLowerCase(), a._id!.toString());
    }
  }

  const attendeeEventIds = new Map<string, Set<string>>();
  const attendeeBadges = new Map<string, Set<string>>();

  for (const event of events) {
    const eventId = event._id!.toString();
    for (const ea of (event.eventAttendees || [])) {
      const aid = ea.attendeeId.toString();
      if (!attendeeEventIds.has(aid)) attendeeEventIds.set(aid, new Set());
      attendeeEventIds.get(aid)!.add(eventId);
    }
    for (const bu of (event.badgedUsers || [])) {
      let aid: string | undefined;
      for (const email of bu.emails) {
        aid = attendeeIdByEmail.get(email.toLowerCase());
        if (aid) break;
      }
      if (!aid) continue;
      if (!attendeeBadges.has(aid)) attendeeBadges.set(aid, new Set());
      for (const badge of bu.badges) {
        attendeeBadges.get(aid)!.add(badge);
      }
    }
  }

  const result: IPlanAttendee[] = [];
  for (const [aid, eventIdSet] of attendeeEventIds) {
    const attendee = attendeeById.get(aid);
    if (!attendee) continue;

    const badges = [...(attendeeBadges.get(aid) || [])];
    const eventCount = eventIdSet.size;
    const badgeCount = badges.length;
    const score = (eventCount > 0 ? 1 + eventCount : 0) + (badgeCount > 0 ? 2 + badgeCount : 0);
    const hasVirtual = [...eventIdSet].some(eid => eventIsVirtual.get(eid) === true);
    const hasInPerson = [...eventIdSet].some(eid => eventIsVirtual.get(eid) === false);

    result.push({
      attendeeId: new ObjectId(aid),
      name: attendee.name,
      email: attendee.emails[0] || '',
      eventIds: [...eventIdSet].map(id => new ObjectId(id)),
      badges,
      score,
      hybrid: hasVirtual && hasInPerson,
    });
  }

  result.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return result;
}

export interface BadgeStats {
  name: string;
  totalEarned: number;
  badgedAttendees: number;
}

// Aggregate badge data across the scope, grouped by badge name.
// totalEarned: sum of session.badges[i].totalEarned across all sessions
//   visible on the (already presenter-filtered) events.
// badgedAttendees: count of unique attendees in the aggregated set who earned
//   this badge. Attendees deduped cross-event by aggregateAttendees upstream.
export function aggregateBadges(
  events: ScopedEvent[],
  attendees: IPlanAttendee[],
  presenter?: string
): BadgeStats[] {
  const totalEarned = new Map<string, number>();
  for (const e of events) {
    for (const s of (e.sessions || [])) {
      if (presenter && s.presenter?.name !== presenter) continue;
      for (const b of (s.badges || [])) {
        if (!b.name) continue;
        totalEarned.set(b.name, (totalEarned.get(b.name) ?? 0) + (b.totalEarned ?? 0));
      }
    }
  }
  const badgedAttendees = new Map<string, number>();
  for (const a of attendees) {
    for (const badge of a.badges) {
      badgedAttendees.set(badge, (badgedAttendees.get(badge) ?? 0) + 1);
    }
  }
  const allNames = new Set<string>([...totalEarned.keys(), ...badgedAttendees.keys()]);
  return [...allNames]
    .map(name => ({
      name,
      totalEarned: totalEarned.get(name) ?? 0,
      badgedAttendees: badgedAttendees.get(name) ?? 0,
    }))
    .sort((a, b) => b.totalEarned - a.totalEarned || a.name.localeCompare(b.name));
}

export interface ScopeStats {
  uniqueAttendees: number;
  badgedUnique: number;
  totalBadges: number;
  inPerson: number;
  hybrid: number;
  multiEvent: number;
  npsAvg: number | null;
  csatAvg: number | null;
  betterEquippedAvg: number | null;
  eventCount: number;
  sessionCount: number;
}

export interface ReportPromptContext {
  scopeKind: 'custom' | 'period';
  periodLabel: string;
  presenter?: string;
  stats: ScopeStats;
  events: Array<{
    name: string;
    date: string;
    location: string;
    virtual: boolean;
    status: string;
    planName: string | null;
    sessionCount: number;
    totalAttendees: number;
    badgedAttendees: number;
    totalBadges: number;
    nps: number | null;
    csat: number | null;
    betterEquipped: number | null;
  }>;
}

// Build the JSON-serializable context handed to the LLM. Intentionally
// excludes attendee names/emails — only aggregates and event-level data.
export async function buildPromptContext(
  scope: ReportScope,
  periodHint?: { fiscalYear?: string; quarter?: string; label?: string },
  presenter?: string
): Promise<ReportPromptContext> {
  const rawEvents = await resolveScopeToEvents(scope);
  const events = await applyPresenterFilter(rawEvents, presenter);
  const attendees = await aggregateAttendees(events);
  const stats = computeScopeStats(events, attendees);
  const planByEventId = await resolvePlansForEvents(events.map(e => e._id!));

  const periodLabel = scope.type === 'period'
    ? [scope.fiscalYear, scope.quarter].filter(Boolean).join(' ')
    : (periodHint?.label ?? ([periodHint?.fiscalYear, periodHint?.quarter].filter(Boolean).join(' ') || 'Custom selection'));

  return {
    scopeKind: scope.type,
    periodLabel,
    ...(presenter ? { presenter } : {}),
    stats,
    events: events.map(e => ({
      name: e.name,
      date: e.period.date,
      location: e.location.virtual ? 'Virtual' : `${e.location.city}, ${e.location.country}`,
      virtual: e.location.virtual,
      status: e.status,
      planName: planByEventId.get(e._id!.toString()) ?? null,
      sessionCount: e.sessionCount,
      totalAttendees: e.report?.attendees?.total ?? 0,
      badgedAttendees: e.report?.attendees?.badgedAttendees ?? 0,
      totalBadges: e.report?.attendees?.totalBadges ?? 0,
      nps: e.report?.nps ?? null,
      csat: e.report?.csat ?? null,
      betterEquipped: e.report?.betterEquipped ?? null,
    })),
  };
}

// Map each event _id to the name of the first enablement plan that contains
// it. Events not assigned to any plan don't appear in the map.
export async function resolvePlansForEvents(eventIds: ObjectId[]): Promise<Map<string, string>> {
  if (eventIds.length === 0) return new Map();
  const db = await getDb();
  const plans = await db.collection<IEnablementPlan>('enablementPlans')
    .find({ eventIds: { $in: eventIds } }, { projection: { name: 1, eventIds: 1 } })
    .toArray();
  const result = new Map<string, string>();
  for (const plan of plans) {
    for (const eid of plan.eventIds) {
      const key = eid.toString();
      if (!result.has(key)) result.set(key, plan.name);
    }
  }
  return result;
}

export function computeScopeStats(
  events: ScopedEvent[],
  attendees: IPlanAttendee[]
): ScopeStats {
  const totalBadges = events.reduce((s, e) => s + (e.report?.attendees?.totalBadges ?? 0), 0);

  const avg = (vals: number[]) =>
    vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  const npsVals = events.map(e => e.report?.nps).filter((v): v is number => typeof v === 'number' && v > 0);
  const csatVals = events.map(e => e.report?.csat).filter((v): v is number => typeof v === 'number' && v > 0);
  const beVals = events.map(e => e.report?.betterEquipped).filter((v): v is number => typeof v === 'number' && v > 0);

  return {
    uniqueAttendees: attendees.length,
    badgedUnique: attendees.filter(a => a.badges.length > 0).length,
    totalBadges,
    inPerson: attendees.filter(a => a.hybrid || a.eventIds.some(eid =>
      events.find(e => e._id!.toString() === eid.toString())?.location.virtual === false
    )).length,
    hybrid: attendees.filter(a => a.hybrid).length,
    multiEvent: attendees.filter(a => a.eventIds.length > 1).length,
    npsAvg: avg(npsVals),
    csatAvg: avg(csatVals),
    betterEquippedAvg: avg(beVals),
    eventCount: events.length,
    sessionCount: events.reduce((s, e) => s + (e.sessionCount ?? (e.sessions || []).length), 0),
  };
}
