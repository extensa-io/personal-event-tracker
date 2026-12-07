import { ObjectId } from 'mongodb';
import type { IAttendee } from '@/server/models/attendee';
import type { IEvent } from '@/server/models/event';
import type { IEnablementPlan } from '@/server/models/enablementPlan';
import type { IAttendeeIdentity, IAttendeeParticipation, IAttendeeAchievement, IBadgeDelivery, IAttendeeProjectionState } from '@/server/models/attendeeHistory';
import { canonicalResolver, emailKey, projectCanonicalEvent } from './projections';
import type { SourceIdentityDecision } from './sourceIdentityReview';
import { checkpointSourceDecisionDigest } from './sourceDecisionDigest';

/** Pure audit: accepts a reviewed snapshot, performs no database or identity writes. */
export function auditCanonicalInvariants(input: {
  attendees: IAttendee[]; events: IEvent[]; identities: IAttendeeIdentity[]; deliveries: IBadgeDelivery[];
  participations: IAttendeeParticipation[]; achievements: IAttendeeAchievement[]; checkpoints: IAttendeeProjectionState[];
  sourceDecisions?: SourceIdentityDecision[];
  plans?: IEnablementPlan[];
}) {
  const failures: { code: string; count: number }[] = [];
  const record = (code: string, count: number) => { if (count) failures.push({ code, count }); };
  const duplicates = (keys: string[]) => keys.length - new Set(keys).size;
  const resolve = canonicalResolver(input.attendees);
  let invalidReferences = 0;
  for (const person of input.attendees) { try { resolve(person._id!); } catch { invalidReferences++; } }
  const refs = [
    ...input.events.flatMap(e => [
      ...(e.eventAttendees ?? []).map(r => r.attendeeId),
      ...(e.possibleMatches ?? []).map(r => r.attendeeId),
      ...(e.badgeEmailConflicts ?? []).flatMap(r => [r.attendeeId, ...r.conflicts.map(c => c.ownedBy)]),
      ...(e.badgeDuplicateReviewGroups ?? []).flatMap(g => [g.attendeeId, ...g.earners.flatMap(r => r.assignedAttendeeId ? [r.assignedAttendeeId] : [])]),
      ...(e.rejectedMatches ?? []).map(r => r.attendeeId),
      ...(e.badgeEarnerAssignments ?? []).flatMap(r => r.attendeeId ? [r.attendeeId] : []),
    ]),
    ...(input.plans ?? []).flatMap(p => (p.planAttendees ?? []).map(r => r.attendeeId)),
    ...input.participations.flatMap(p => p.evidence.map(e => e.sourceAttendeeId)),
    ...input.achievements.flatMap(a => a.observations.map(o => o.sourceAttendeeId)),
    ...input.identities.flatMap(i => i.attendeeId ? [i.attendeeId] : []),
    ...input.participations.map(p => p.attendeeId), ...input.achievements.map(a => a.attendeeId),
    ...input.checkpoints.flatMap(c => c.earned.flatMap(o => [o.ownerId, o.attributedAttendeeId].filter((id): id is NonNullable<typeof id> => !!id))),
  ];
  for (const id of refs) { try { resolve(typeof id === 'string' ? new ObjectId(id) : id); } catch { invalidReferences++; } }
  record('invalid-canonical-reference', invalidReferences);
  const aliases = input.attendees.filter(a => a.status !== 'merged').flatMap(a => [...new Set((a.emails ?? []).map(emailKey).filter(Boolean))]);
  record('duplicate-active-alias', duplicates(aliases));
  record('duplicate-identity-source', duplicates(input.identities.map(i => i.sourceKey)));
  record('duplicate-delivery-source', duplicates(input.deliveries.map(d => d.sourceKey)));
  record('duplicate-participation', duplicates(input.participations.map(p => `${p.eventId}|${p.attendeeId}`)));
  record('duplicate-achievement', duplicates(input.achievements.map(a => `${a.attendeeId}|${a.definitionKey}`)));
  const eventIds = new Set(input.events.map(e => String(e._id)));
  const identityIds = new Set(input.identities.map(i => String(i._id)));
  const deliveryIds = new Set(input.deliveries.map(d => String(d._id)));
  record('dangling-plan-event', (input.plans ?? []).flatMap(p => p.eventIds).filter(id => !eventIds.has(String(id))).length);
  record('invalid-plan-attendee-event', (input.plans ?? []).flatMap(p => {
    const membership = new Set(p.eventIds.map(String));
    return (p.planAttendees ?? []).flatMap(r => r.eventIds).filter(id => !eventIds.has(String(id)) || !membership.has(String(id)));
  }).length);
  record('dangling-checkpoint-event', input.checkpoints.filter(c => !eventIds.has(String(c._id))).length);
  record('dangling-checkpoint-delivery', input.checkpoints.flatMap(c => c.earned).filter(o => !deliveryIds.has(String(o.deliveryId))).length);
  const sessionsByEvent = new Map(input.events.map(e => [String(e._id), new Set((e.sessions ?? []).map(s => String(s._id)))]));
  const invalidSessions = (eventId: unknown, ids: unknown[]) => ids.filter(id => !sessionsByEvent.get(String(eventId))?.has(String(id))).length;
  record('dangling-history-session', input.achievements.flatMap(a => a.observations).reduce((sum, o) => sum + invalidSessions(o.eventId, o.sessionIds), 0) +
    input.checkpoints.reduce((sum, c) => sum + c.earned.reduce((count, o) => count + invalidSessions(c._id, o.sessionIds), 0), 0));
  record('dangling-history-event', input.participations.filter(p => !eventIds.has(String(p.eventId))).length + input.achievements.flatMap(a => a.observations).filter(o => !eventIds.has(String(o.eventId))).length);
  record('dangling-delivery-identity', input.deliveries.filter(d => !identityIds.has(String(d.identityId))).length);
  record('dangling-achievement-delivery', input.achievements.flatMap(a => a.observations).filter(o => !deliveryIds.has(String(o.deliveryId))).length);
  let unavailable = 0, manualFailures = 0, oneDefinitionFailures = 0;
  const retainedIssues: Record<string, number> = {};

  for (const event of input.events) {
    try {
      const snapshot = input.checkpoints.find(c => String(c._id) === String(event._id)) ?? null;
      const projection = projectCanonicalEvent(event, input.participations.filter(p => p.eventId.equals(event._id!)), snapshot, input.attendees);
      if (projection.state !== 'ready' || !!snapshot && snapshot.sourceDecisionDigest !== checkpointSourceDecisionDigest(snapshot, input.sourceDecisions ?? []) || !projection.sourceCounts.retainedEarnedRecords && (event.report?.attendees?.totalBadges ?? 0) > 0) unavailable++;
      for (const issue of snapshot?.issues ?? []) retainedIssues[issue.code] = (retainedIssues[issue.code] ?? 0) + 1;
      if (event.report?.attendees?.totalIsManual && projection.compatibility.attendees.total !== event.report.attendees.total) manualFailures++;
      if (new Set(snapshot?.earned.filter(o => !o.staff).map(o => o.definitionKey)).size === 1 && projection.metrics.badgedAttendees !== projection.metrics.badgesByAttendees) oneDefinitionFailures++;
    } catch { unavailable++; }
  }
  record('manual-total-invariant', manualFailures); record('one-definition-invariant', oneDefinitionFailures);
  record('unavailable-event-authority', unavailable);
  return { passed: failures.length === 0, events: input.events.length, failures, retainedIssues,
    unresolvedIdentities: input.identities.filter(i => ['unresolved', 'conflict'].includes(i.state)).length };
}
