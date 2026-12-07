import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';
import type { IEvent, IEventAttendee } from '@/server/models/event';
import type { IAttendee } from '@/server/models/attendee';
import type { IAttendeeParticipation, IAttendeeProjectionState } from '@/server/models/attendeeHistory';

export const HISTORY_PROJECTION_VERSION = 1;
export const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const emailKey = (value: string): string => value.trim().toLowerCase();

/** Resolves stable old IDs, refusing missing targets/cycles instead of inventing people. */
export function canonicalResolver(attendees: IAttendee[]) {
  const byId = new Map(attendees.map(a => [a._id!.toHexString(), a]));
  return (id: ObjectId): ObjectId => {
    let current = id;
    const seen = new Set<string>();
    while (true) {
      const key = current.toHexString();
      if (seen.has(key)) throw new Error('Canonical redirect cycle');
      seen.add(key);
      const person = byId.get(key);
      if (!person) throw new Error('Missing canonical attendee');
      if (person.status !== 'merged') return current;
      if (!person.mergedInto) throw new Error('Missing canonical redirect');
      current = person.mergedInto;
    }
  };
}

export function identityDigest(attendees: IAttendee[]): string {
  return digest([...attendees].sort((a, b) => a._id!.toHexString().localeCompare(b._id!.toHexString()))
    .map(a => [a._id, a.status, a.mergedInto, [...(a.emails ?? [])].map(emailKey).sort()]));
}

export function checkpointIdentityDigest(snapshot: IAttendeeProjectionState, attendees: IAttendee[]): string {
  const dependencies = snapshot.identityDependencies;
  if (!dependencies) return identityDigest(attendees);
  const ids = new Set(dependencies.attendeeIds.map(String));
  const emails = new Set(dependencies.emails.map(emailKey));
  const byId = new Map(attendees.map(person => [String(person._id), person]));
  for (const person of attendees) if (person.status !== 'merged' && person.emails.some(email => emails.has(emailKey(email)))) ids.add(String(person._id));
  // Include every redirect hop, including missing targets (encoded below).
  for (const id of ids) {
    const target = byId.get(id)?.mergedInto;
    if (target) ids.add(String(target));
  }
  return digest([...ids].sort().map(id => {
    const person = byId.get(id);
    return person ? [id, person.status, person.mergedInto, [...person.emails].map(emailKey).sort()] : [id, 'missing'];
  }));
}

export function eventHistoryDigest(event: IEvent): string {
  return digest({ roster: event.eventAttendees, source: event.attendeeListSource, imported: event.attendeeListImported,
    zoom: event.zoomStats, sessions: event.sessions, assignments: event.badgeEarnerAssignments,
    rejected: event.rejectedMatches, conflicts: event.badgeEmailConflicts, duplicates: event.badgeDuplicateReviewGroups,
    report: event.report?.attendees, location: event.location, period: event.period });
}

export interface CanonicalMetrics {
  attendanceOccurrences: number;
  uniqueParticipants: number;
  uniqueEarners: number;
  badgedAttendees: number;
  totalBadges: number;
  badgesByAttendees: number;
  unresolvedIdentities: number;
}

export interface EventHistoryProjection {
  eventId: string;
  version: number;
  state: 'missing' | 'stale' | 'ready' | 'issues';
  mode: 'shadow';
  metrics: CanonicalMetrics;
  compatibility: { eventAttendees: IEventAttendee[]; attendees: { total: number; totalIsManual?: boolean; badgedAttendees: number; totalBadges: number; badgesByAttendees: number } };
  /** Internal keys allow correct cross-event deduplication, never a public identity list. */
  participantIds: string[];
  earnerIds: string[];
  achievementKeys: string[];
  attendeeAchievementKeys: string[];
  issues: IAttendeeProjectionState['issues'];
  sourceCounts: { retainedEarnedRecords: number; rawSessionPlatformCount: number; quarantinedSources: number };
  comparison: { metric: string; legacy: number; canonical: number; delta: number; explanation: string }[];
}

const rank = { premium: 0, meaningful: 1, low: 2, registered: 3 };

export function projectCanonicalEvent(
  event: IEvent,
  participations: IAttendeeParticipation[],
  snapshot: IAttendeeProjectionState | null,
  attendees: IAttendee[],
  presenter?: string,
): EventHistoryProjection {
  const resolve = canonicalResolver(attendees);
  const rows = new Map<string, IEventAttendee>();
  const confirmed = new Set<string>();
  for (const participation of participations) {
    if (!participation.active) continue;
    const id = resolve(participation.attendeeId).toHexString();
    const previous = rows.get(id);
    if (!previous || rank[participation.engagement] < rank[previous.engagement]) rows.set(id, { attendeeId: new ObjectId(id), engagement: participation.engagement });
    if (participation.confirmed) confirmed.add(id);
  }
  const fullEventBadged = new Set<string>();
  for (const observation of snapshot?.earned ?? []) {
    if (observation.staff || observation.notOnRoster || !observation.attributedAttendeeId) continue;
    const target = resolve(observation.attributedAttendeeId).toHexString();
    if (confirmed.has(target)) fullEventBadged.add(target);
  }
  // Attendance remains event-level even when badge scope is narrowed to a presenter.
  for (const target of fullEventBadged) {
    const row = rows.get(target);
    if (row) rows.set(target, { ...row, engagement: 'premium' });
  }
  const selectedSessions = new Set((event.sessions ?? []).filter(s => !presenter || s.presenter?.name === presenter).flatMap(s => s._id ? [s._id.toHexString()] : []));
  const earners = new Set<string>();
  const achievements = new Set<string>();
  const attendeeAchievements = new Set<string>();
  const badged = new Set<string>();
  const unresolved = new Set<string>();
  for (const observation of snapshot?.earned ?? []) {
    if (observation.staff) continue;
    if (presenter && !observation.sessionIds.some(id => selectedSessions.has(id.toHexString()))) continue;
    const owner = observation.ownerId ? resolve(observation.ownerId).toHexString() : null;
    const target = observation.attributedAttendeeId ? resolve(observation.attributedAttendeeId).toHexString() : null;
    const identity = owner ?? `unresolved:${observation.sourceIdentityKey}`;
    earners.add(identity);
    achievements.add(`${identity}|${observation.definitionKey}`);
    if (!owner) unresolved.add(observation.sourceIdentityKey);
    if (target && !observation.notOnRoster && confirmed.has(target)) {
      badged.add(target);
      attendeeAchievements.add(`${target}|${observation.definitionKey}`);
      // Match existing Zoom badge promotion semantics without asserting new attendance.
      const row = rows.get(target);
      if (row) rows.set(target, { ...row, engagement: 'premium' });
    }
  }
  const roster = [...rows.values()];
  const total = resolveAttendeeTotal({ virtual: event.location?.virtual === true, hasZoomStats: !!event.zoomStats,
    eventAttendees: roster, badgedAttendees: fullEventBadged.size, currentTotal: event.report?.attendees?.total,
    totalIsManual: event.report?.attendees?.totalIsManual });
  const current = !!snapshot && snapshot.version === HISTORY_PROJECTION_VERSION && snapshot.inputDigest === eventHistoryDigest(event) && snapshot.identityDigest === checkpointIdentityDigest(snapshot, attendees);
  const metrics: CanonicalMetrics = { attendanceOccurrences: total, uniqueParticipants: confirmed.size,
    uniqueEarners: earners.size, badgedAttendees: badged.size, totalBadges: achievements.size,
    badgesByAttendees: attendeeAchievements.size, unresolvedIdentities: unresolved.size };
  const canonical = { total, badgedAttendees: badged.size, totalBadges: achievements.size, badgesByAttendees: attendeeAchievements.size };
  return {
    eventId: event._id!.toHexString(), version: HISTORY_PROJECTION_VERSION, mode: 'shadow',
    state: !snapshot ? 'missing' : !current ? 'stale' : snapshot.issues.length ? 'issues' : 'ready', metrics,
    compatibility: { eventAttendees: roster, attendees: { ...canonical, ...(event.report?.attendees?.totalIsManual ? { totalIsManual: true } : {}) } },
    participantIds: [...confirmed], earnerIds: [...earners], achievementKeys: [...achievements], attendeeAchievementKeys: [...attendeeAchievements], issues: snapshot?.issues ?? [],
    sourceCounts: { retainedEarnedRecords: new Set((snapshot?.earned ?? []).map(o => o.deliveryId.toHexString())).size,
      rawSessionPlatformCount: (event.sessions ?? []).reduce((sum, s) => sum + (s.badges ?? []).reduce((count, b) => count + (b.totalEarned ?? 0), 0), 0),
      quarantinedSources: new Set((snapshot?.issues ?? []).map(i => i.sourceId)).size },
    comparison: Object.entries(canonical).map(([metric, value]) => {
      const legacy = event.report?.attendees?.[metric as keyof typeof canonical] ?? 0;
      const reasons = [
        !snapshot ? 'No canonical source backfill exists for this event' : !current ? 'Source/identity inputs changed since the shadow checkpoint' : '',
        snapshot?.issues.length ? `Quarantined source evidence: ${[...new Set(snapshot.issues.map(issue => issue.code))].join(', ')}` : '',
        confirmed.size !== rows.size ? 'Badge-derived/unknown roster rows do not establish confirmed participation' : '',
        unresolved.size ? 'Unresolved source identities remain separate from confirmed people' : '',
        metric === 'totalBadges' || metric === 'badgesByAttendees' ? 'Repeated awards/aliases deduplicate by canonical person and provider template, not badge label' : '',
        metric === 'total' ? 'Attendance uses the existing source-specific resolver and preserves manual totals' : '',
        presenter ? 'Badge counts are presenter-session scoped; attendance stays event-level' : '',
      ].filter(Boolean);
      return { metric, legacy, canonical: value, delta: value - legacy,
        explanation: value === legacy ? 'Parity' : `${reasons.join('; ') || 'Canonical confirmed-roster attribution differs from legacy event decisions'}. Review required; no authority cutover.` };
    }),
  };
}

/** Both plans and stats consume this same scoped aggregation, not sums labeled unique people. */
export function projectCanonicalScope(events: EventHistoryProjection[]): CanonicalMetrics & { state: EventHistoryProjection['state']; mode: 'shadow'; version: number } {
  const unique = (field: 'participantIds' | 'earnerIds' | 'achievementKeys' | 'attendeeAchievementKeys') => new Set(events.flatMap(e => e[field]));
  const badged = new Set(events.flatMap(e => e.attendeeAchievementKeys.map(key => key.split('|')[0])));
  return { mode: 'shadow', version: HISTORY_PROJECTION_VERSION,
    state: events.some(e => e.state === 'missing') ? 'missing' : events.some(e => e.state === 'stale') ? 'stale' : events.some(e => e.state === 'issues') ? 'issues' : 'ready',
    attendanceOccurrences: events.reduce((sum, e) => sum + e.metrics.attendanceOccurrences, 0),
    uniqueParticipants: unique('participantIds').size, uniqueEarners: unique('earnerIds').size,
    totalBadges: unique('achievementKeys').size, badgesByAttendees: unique('attendeeAchievementKeys').size,
    badgedAttendees: badged.size, unresolvedIdentities: new Set(events.flatMap(e => e.earnerIds.filter(id => id.startsWith('unresolved:')))).size };
}
