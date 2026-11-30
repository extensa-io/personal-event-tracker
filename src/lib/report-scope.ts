import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';
import { IAttendee } from '@/server/models/attendee';
import { IEnablementPlan, IPlanAttendee } from '@/server/models/enablementPlan';
import { ReportScope } from '@/server/models/report';
import { canonicalAuthorityEnabled, canonicalizeEvents, canonicalScopeAttendees, readCanonicalScope, requireCanonicalReady, attendeesFromCanonicalSnapshot, eventsFromCanonicalSnapshot, type CanonicalScopeSnapshot } from '@/lib/attendees/authority';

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

export type ScopedEvent = WithId<IEvent> & { sessionCount: number; canonicalProjection?: import('@/lib/attendees/projections').EventHistoryProjection; scopedPresenter?: string; canonicalSnapshot?: CanonicalScopeSnapshot };

/** Captured snapshot is server-internal and must never be serialized as an API payload. */
export function scopedEventsFromSnapshot(snapshot: CanonicalScopeSnapshot): ScopedEvent[] {
  return eventsFromCanonicalSnapshot<WithId<IEvent>>(snapshot, true).map(e => ({ ...e,
    sessionCount: (e.sessions ?? []).filter(s => !snapshot.presenter || s.presenter?.name === snapshot.presenter).length }));
}

function capturedSnapshot(events: IEvent[]): CanonicalScopeSnapshot | undefined {
  const snapshots = (events as ScopedEvent[]).map(e => e.canonicalSnapshot);
  if (!snapshots.length || !snapshots[0]) return undefined;
  if (snapshots.some(s => s !== snapshots[0])) throw new Error('Mixed canonical scope snapshots');
  return snapshots[0];
}

// Lowercased emails of every attendee referenced by the given events, keyed by
// attendee _id string. One query for the whole event set.
async function loadAttendeeEmails(events: WithId<IEvent>[]): Promise<Map<string, string[]>> {
  const idStrs = new Set<string>();
  for (const e of events) {
    for (const ea of (e.eventAttendees || [])) idStrs.add(ea.attendeeId.toString());
  }
  if (idStrs.size === 0) return new Map();

  const db = await getDb();
  const docs = await db.collection<IAttendee>('attendees')
    .find({ _id: { $in: [...idStrs].map(id => new ObjectId(id)) } })
    .toArray();
  return new Map(docs.map(a => [a._id!.toString(), a.emails.map(e => e.toLowerCase())]));
}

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
  if (canonicalAuthorityEnabled()) {
    const projected = await canonicalizeEvents(events, presenter, true);
    return projected.map(e => ({ ...e, scopedPresenter: presenter,
      sessionCount: (e.sessions ?? []).filter(s => !presenter || s.presenter?.name === presenter).length }));
  }
  if (!presenter) {
    return events.map(e => ({ ...e, sessionCount: (e.sessions || []).length }));
  }

  const emailsById = await loadAttendeeEmails(events);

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
  if (canonicalAuthorityEnabled()) {
    const snapshot = capturedSnapshot(events);
    return snapshot ? attendeesFromCanonicalSnapshot(snapshot) : canonicalScopeAttendees(events.map(e => e._id!), (events[0] as ScopedEvent)?.scopedPresenter);
  }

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

export interface BadgeEventStats {
  eventId: string;
  eventName: string;
  date: string;
  totalEarned: number;
  badgedAttendees: number;
}

export interface BadgeStats {
  name: string;
  totalEarned: number;
  badgedAttendees: number;
  byEvent: BadgeEventStats[];
}

// Aggregate badge data across the scope, grouped by badge name, with a
// per-event breakdown of where each badge was earned.
// totalEarned: sum of session.badges[i].totalEarned across all sessions
//   visible on the (already presenter-filtered) events.
// badgedAttendees: count of unique attendees in the aggregated set who earned
//   this badge. Attendees deduped cross-event by aggregateAttendees upstream,
//   so the parent row is not the sum of its byEvent rows when someone earned
//   the same badge at two events.
export async function aggregateBadges(
  events: ScopedEvent[],
  attendees: IPlanAttendee[],
  presenter?: string
): Promise<BadgeStats[]> {
  if (canonicalAuthorityEnabled()) {
    const scope = capturedSnapshot(events) ?? await readCanonicalScope({ _id: { $in: events.map(e => e._id!) } }, presenter);
    if (scope.presenter !== presenter) throw new Error('Badge scope differs from captured presenter scope');
    requireCanonicalReady(scope.projections);
    const definitions = new Map<string, { name: string; earners: Set<string>; participants: Set<string>; byEvent: BadgeEventStats[] }>();
    for (const projection of scope.projections) {
      const event = scope.events.find(e => String(e._id) === projection.eventId)!;
      const checkpoint = scope.checkpoints.find(c => String(c._id) === projection.eventId)!;
      const sessions = new Set((event.sessions ?? []).filter(s => !presenter || s.presenter?.name === presenter).map(s => String(s._id)));
      const keys = new Set(checkpoint.earned.filter(o => !o.staff && (!presenter || o.sessionIds.some(s => sessions.has(String(s))))).map(o => o.definitionKey));
      for (const key of keys) {
        const entry = definitions.get(key) ?? { name: checkpoint.earned.find(o => o.definitionKey === key)!.badgeName, earners: new Set<string>(), participants: new Set<string>(), byEvent: [] };
        const earners = projection.achievementKeys.filter(k => k.endsWith(`|${key}`));
        const participants = projection.attendeeAchievementKeys.filter(k => k.endsWith(`|${key}`));
        earners.forEach(k => entry.earners.add(k)); participants.forEach(k => entry.participants.add(k));
        entry.byEvent.push({ eventId: projection.eventId, eventName: event.name, date: event.period?.date ?? '', totalEarned: earners.length, badgedAttendees: participants.length });
        definitions.set(key, entry);
      }
    }
    return [...definitions.values()].map(d => ({ name: d.name, totalEarned: d.earners.size, badgedAttendees: d.participants.size, byEvent: d.byEvent }))
      .sort((a, b) => b.totalEarned - a.totalEarned || a.name.localeCompare(b.name));
  }
  const emailsById = await loadAttendeeEmails(events);

  // badge name -> eventId -> per-event counts
  const perEvent = new Map<string, Map<string, BadgeEventStats>>();
  const rowFor = (badge: string, e: ScopedEvent): BadgeEventStats => {
    if (!perEvent.has(badge)) perEvent.set(badge, new Map());
    const byEvent = perEvent.get(badge)!;
    const key = e._id!.toString();
    if (!byEvent.has(key)) {
      byEvent.set(key, {
        eventId: key,
        eventName: e.name,
        date: e.period.date,
        totalEarned: 0,
        badgedAttendees: 0,
      });
    }
    return byEvent.get(key)!;
  };

  for (const e of events) {
    for (const s of (e.sessions || [])) {
      if (presenter && s.presenter?.name !== presenter) continue;
      for (const b of (s.badges || [])) {
        if (!b.name) continue;
        rowFor(b.name, e).totalEarned += b.totalEarned ?? 0;
      }
    }

    // Attendees of this event who earned each badge, matched by email.
    for (const ea of (e.eventAttendees || [])) {
      const emails = emailsById.get(ea.attendeeId.toString()) || [];
      if (emails.length === 0) continue;
      const earned = new Set<string>();
      for (const bu of (e.badgedUsers || [])) {
        if (!bu.emails.some(buEmail => emails.includes(buEmail.toLowerCase()))) continue;
        for (const badge of bu.badges) earned.add(badge);
      }
      for (const badge of earned) rowFor(badge, e).badgedAttendees += 1;
    }
  }

  const badgedAttendees = new Map<string, number>();
  for (const a of attendees) {
    for (const badge of a.badges) {
      badgedAttendees.set(badge, (badgedAttendees.get(badge) ?? 0) + 1);
    }
  }

  const allNames = new Set<string>([...perEvent.keys(), ...badgedAttendees.keys()]);
  return [...allNames]
    .map(name => {
      const byEvent = [...(perEvent.get(name)?.values() ?? [])]
        .sort((a, b) => b.totalEarned - a.totalEarned || a.date.localeCompare(b.date));
      return {
        name,
        totalEarned: byEvent.reduce((s, r) => s + r.totalEarned, 0),
        badgedAttendees: badgedAttendees.get(name) ?? 0,
        byEvent,
      };
    })
    .sort((a, b) => b.totalEarned - a.totalEarned || a.name.localeCompare(b.name));
}

export interface EventQuote {
  eventName: string;
  date: string;
  /** 'insight' = hand-curated (and optionally AI-polished) quote; 'review' = survey free-text. */
  kind: 'insight' | 'review';
  name: string;
  company: string | null;
  text: string;
}

// Pull attendee voices off the events in scope. Emails are dropped on purpose:
// these quotes end up in a shareable report and in the LLM prompt, so only the
// name and company travel. An insight polished from a survey review would
// otherwise appear twice, so the same text is kept once, insight first.
export function collectQuotes(events: WithId<IEvent>[]): EventQuote[] {
  const seen = new Set<string>();
  const quotes: EventQuote[] = [];

  const push = (e: WithId<IEvent>, kind: EventQuote['kind'], name: string, company: string | null, text: string) => {
    const trimmed = (text || '').trim();
    if (!trimmed) return;
    const key = `${e._id!.toString()}:${trimmed.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    quotes.push({
      eventName: e.name,
      date: e.period.date,
      kind,
      name: publicQuoteName(name),
      company: company?.trim() || null,
      text: trimmed,
    });
  };

  for (const e of events) {
    for (const i of (e.report?.insights || [])) {
      push(e, 'insight', i?.name, null, i?.text);
    }
    for (const r of (e.report?.reviews || [])) {
      push(e, 'review', r?.attendee?.name, r?.attendee?.company ?? null, r?.text);
    }
  }

  return quotes;
}

/** Public attribution never includes email or a full surname. */
export function publicQuoteName(name: string): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length || parts.some(p => p.includes('@'))) return '';
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts.at(-1)![0].toUpperCase()}.`;
}

export function quoteAttribution(q: EventQuote): string {
  return [publicQuoteName(q.name), q.company].filter(Boolean).join(', ');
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
  /** Attendee insights and survey reviews, verbatim. Name + company only, no emails. */
  quotes: EventQuote[];
}

// Build the JSON-serializable context handed to the LLM. Carries aggregates,
// event-level data, and attendee quotes (name + company); attendee emails and
// the full attendee roster are intentionally excluded.
export async function buildPromptContext(
  scope: ReportScope,
  periodHint?: { fiscalYear?: string; quarter?: string; label?: string },
  presenter?: string
): Promise<ReportPromptContext> {
  const snapshot = canonicalAuthorityEnabled() ? await readCanonicalScope({}, presenter, undefined, scope) : null;
  const events = snapshot ? scopedEventsFromSnapshot(snapshot) : await applyPresenterFilter(await resolveScopeToEvents(scope), presenter);
  const attendees = await aggregateAttendees(events);
  const stats = computeScopeStats(events, attendees);
  const planByEventId = snapshot ? new Map(snapshot.plans.flatMap(p => p.eventIds.map(id => [String(id), p.name] as const))) : await resolvePlansForEvents(events.map(e => e._id!));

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
    quotes: collectQuotes(events),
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
  const totalBadges = canonicalAuthorityEnabled()
    ? new Set(events.flatMap(e => e.canonicalProjection?.achievementKeys ?? [])).size
    : events.reduce((s, e) => s + (e.report?.attendees?.totalBadges ?? 0), 0);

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
