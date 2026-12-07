import { ObjectId, type Db, type Filter } from 'mongodb';
import { getDb } from '@/lib/db';
import type { IEvent } from '@/server/models/event';
import type { IAttendee } from '@/server/models/attendee';
import type { IAttendeeParticipation, IAttendeeProjectionState } from '@/server/models/attendeeHistory';
import type { IPlanAttendee, IEnablementPlan } from '@/server/models/enablementPlan';
import type { ReportScope } from '@/server/models/report';
import type { SourceIdentityDecision } from './sourceIdentityReview';
import { sourceDecisionDigest, checkpointSourceDecisionDigest } from './sourceDecisionDigest';
import { canonicalResolver, projectCanonicalEvent, projectCanonicalScope, type EventHistoryProjection } from './projections';

/** Operator-only rollout switch. Never enable from a request or browser input. */
export const canonicalAuthorityEnabled = () => process.env.ATTENDEE_CANONICAL_AUTHORITY === 'approved';

export class CanonicalProjectionUnavailable extends Error {
  constructor(public readonly states: { eventId: string; state: string }[]) {
    super('Canonical metrics unavailable: refresh or review affected events before continuing');
    this.name = 'CanonicalProjectionUnavailable';
  }
}

/** One snapshot for the entire scope; no parallel operations on a transaction session. */
export async function readCanonicalScope(filter: Filter<IEvent>, presenter?: string, targetDb?: Db, reportScope?: ReportScope) {
  const db = targetDb ?? await getDb();
  const session = db.client.startSession();
  try {
    return await session.withTransaction(async () => {
      const plans = await db.collection<IEnablementPlan>('enablementPlans').find({}, { session }).toArray();
      let selectedFilter = filter;
      if (reportScope?.type === 'period') selectedFilter = { 'period.fiscalYear': reportScope.fiscalYear,
        ...(reportScope.quarter ? { 'period.quarter': reportScope.quarter } : {}) };
      if (reportScope?.type === 'custom') {
        const selectedPlanIds = new Set(reportScope.planIds.map(String));
        const selectedPlans = plans.filter(p => selectedPlanIds.has(String(p._id)));
        if (selectedPlans.length !== selectedPlanIds.size) throw new CanonicalProjectionUnavailable([{ eventId: 'plan-scope', state: 'missing' }]);
        selectedFilter = { _id: { $in: [...selectedPlans.flatMap(p => p.eventIds), ...reportScope.eventIds] } };
      }
      const events = await db.collection<IEvent>('events').find(selectedFilter, { session }).sort({ 'period.date': 1, _id: 1 }).toArray();
      // Explicit ID scopes must not silently drop deleted/dangling event references.
      const selected = (selectedFilter._id as { $in?: ObjectId[] } | undefined)?.$in;
      if (selected && new Set(selected.map(String)).size !== events.length) throw new CanonicalProjectionUnavailable([{ eventId: 'scope', state: 'missing' }]);
      const ids = events.map(e => e._id!);
      const attendees = await db.collection<IAttendee>('attendees').find({}, { session }).toArray();
      const participations = await db.collection<IAttendeeParticipation>('attendeeParticipations').find({ eventId: { $in: ids } }, { session }).toArray();
      const checkpoints = await db.collection<IAttendeeProjectionState>('attendeeProjectionStates').find({ _id: { $in: ids } }, { session }).toArray();
      const decisions = await db.collection<SourceIdentityDecision>('attendeeSourceIdentityDecisions').find({}, { session }).toArray();
      const policyDigest = sourceDecisionDigest(decisions);
      const checkpointById = new Map(checkpoints.map(c => [String(c._id), c]));
      const projections = events.filter(e => !presenter || e.sessions?.some(s => s.presenter?.name === presenter)).map(event =>
        projectCanonicalEvent(event, participations.filter(p => p.eventId.equals(event._id!)), checkpointById.get(String(event._id)) ?? null, attendees, presenter));
      for (const projection of projections) {
        const checkpoint = checkpointById.get(projection.eventId);
        if (checkpoint && checkpoint.sourceDecisionDigest !== checkpointSourceDecisionDigest(checkpoint, decisions)) projection.state = 'stale';
      }
      return { events, attendees, participations, checkpoints, plans, presenter, sourceDecisionDigest: policyDigest, sourceDecisions: decisions, projections, metrics: projectCanonicalScope(projections) };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' });
  } finally { await session.endSession(); }
}

export function requireCanonicalReady(projections: EventHistoryProjection[]): void {
  const unavailable = projections.filter(p => p.state !== 'ready' ||
    // No-source historical counters require an explicit archival disposition, not zero replacement.
    p.sourceCounts.retainedEarnedRecords === 0 && p.comparison.some(c => (c.metric === 'totalBadges' || c.metric === 'badgesByAttendees') && c.legacy > 0));
  if (unavailable.length) throw new CanonicalProjectionUnavailable(unavailable.map(p => ({ eventId: p.eventId, state: p.state })));
}

/** Compatibility output is derived, never an independent counter or a persisted report rewrite. */
export async function canonicalizeEvents<T extends IEvent>(events: T[], presenter?: string, includeInternalProjection = false): Promise<T[]> {
  if (!canonicalAuthorityEnabled() || !events.length) return events;
  const scope = await readCanonicalScope({ _id: { $in: events.map(e => e._id!) } }, presenter);
  if (scope.events.length !== new Set(events.map(e => String(e._id))).size) throw new CanonicalProjectionUnavailable([{ eventId: 'scope', state: 'missing' }]);
  return eventsFromCanonicalSnapshot<T>(scope, includeInternalProjection, events);
}

export function eventsFromCanonicalSnapshot<T extends IEvent = IEvent>(scope: CanonicalScopeSnapshot, includeInternalProjection = false, ordered: IEvent[] = scope.events): T[] {
  requireCanonicalReady(scope.projections);
  const projectionById = new Map(scope.projections.map(p => [p.eventId, p]));
  // Use snapshot event metadata too, not a roster from a different read.
  const snapshotById = new Map(scope.events.map(e => [String(e._id), e]));
  return ordered.flatMap(original => {
    const event = snapshotById.get(String(original._id))!;
    const projection = projectionById.get(String(event._id));
    return projection ? [{ ...event, ...(includeInternalProjection ? { canonicalProjection: projection, canonicalSnapshot: scope, scopedPresenter: scope.presenter } : {}), eventAttendees: projection.compatibility.eventAttendees,
      report: { ...event.report, attendees: projection.compatibility.attendees } } as T] : [];
  });
}

export type CanonicalScopeSnapshot = Awaited<ReturnType<typeof readCanonicalScope>>;

/** Re-scope from captured data, never a second database read for presenter tables. */
export function rescopeCanonicalSnapshot(snapshot: CanonicalScopeSnapshot, presenter?: string): CanonicalScopeSnapshot {
  const checkpoints = new Map(snapshot.checkpoints.map(c => [String(c._id), c]));
  const projections = snapshot.events.filter(e => !presenter || e.sessions?.some(s => s.presenter?.name === presenter)).map(event =>
    projectCanonicalEvent(event, snapshot.participations.filter(p => p.eventId.equals(event._id!)), checkpoints.get(String(event._id)) ?? null, snapshot.attendees, presenter));
  for (const projection of projections) {
    const checkpoint = checkpoints.get(projection.eventId);
    if (checkpoint && checkpoint.sourceDecisionDigest !== checkpointSourceDecisionDigest(checkpoint, snapshot.sourceDecisions)) projection.state = 'stale';
  }
  return { ...snapshot, presenter, projections, metrics: projectCanonicalScope(projections) };
}

/** Confirmed participation only; badge ownership is deliberately not event attendance. */
export async function canonicalScopeAttendees(eventIds: ObjectId[], presenter?: string): Promise<IPlanAttendee[]> {
  return attendeesFromCanonicalSnapshot(await readCanonicalScope({ _id: { $in: eventIds } }, presenter));
}

export function attendeesFromCanonicalSnapshot(scope: CanonicalScopeSnapshot): IPlanAttendee[] {
  requireCanonicalReady(scope.projections);
  const presenter = scope.presenter;
  const resolve = canonicalResolver(scope.attendees);
  const byId = new Map(scope.attendees.filter(a => a.status !== 'merged').map(a => [String(a._id), a]));
  const people = new Map<string, { events: Set<string>; definitions: Map<string, string> }>();
  for (const projection of scope.projections) {
    const event = scope.events.find(e => String(e._id) === projection.eventId)!;
    const sessions = new Set((event.sessions ?? []).filter(s => !presenter || s.presenter?.name === presenter).map(s => String(s._id)));
    const checkpoint = scope.checkpoints.find(c => String(c._id) === projection.eventId)!;
    for (const id of projection.participantIds) {
      const entry = people.get(id) ?? { events: new Set<string>(), definitions: new Map<string, string>() };
      entry.events.add(projection.eventId);
      for (const earned of checkpoint.earned) {
        if (!earned.staff && !earned.notOnRoster && earned.attributedAttendeeId && String(resolve(earned.attributedAttendeeId)) === id &&
          (!presenter || earned.sessionIds.some(s => sessions.has(String(s))))) entry.definitions.set(earned.definitionKey, earned.badgeName);
      }
      people.set(id, entry);
    }
  }
  return [...people].map(([id, entry]) => {
    const person = byId.get(id)!;
    const virtual = [...entry.events].some(id => scope.events.find(e => String(e._id) === id)?.location?.virtual === true);
    const inPerson = [...entry.events].some(id => scope.events.find(e => String(e._id) === id)?.location?.virtual === false);
    return { attendeeId: new ObjectId(id), name: person.name, email: person.emails?.[0] ?? '', eventIds: [...entry.events].map(id => new ObjectId(id)),
      // Distinct definitions can have identical labels: preserve both for counts.
      badges: [...entry.definitions.values()], score: 1 + entry.events.size + (entry.definitions.size ? 2 + entry.definitions.size : 0), hybrid: virtual && inPerson };
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}
