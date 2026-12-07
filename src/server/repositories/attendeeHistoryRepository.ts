import { SOURCE_DECISIONS, sourceObservationDigest, type SourceIdentityDecision } from '@/lib/attendees/sourceIdentityReview';
import { ObjectId, type Db } from 'mongodb';
import { getDb } from '@/lib/db';
import type { IEvent } from '@/server/models/event';
import type { IAttendee } from '@/server/models/attendee';
import type { IEnablementPlan } from '@/server/models/enablementPlan';
import type { IEarnedBadgeSource, IAttendeeIdentity, IBadgeDelivery, IAttendeeParticipation, IAttendeeAchievement, IAttendeeProjectionState } from '@/server/models/attendeeHistory';
import { canonicalResolver, digest, emailKey, eventHistoryDigest, checkpointIdentityDigest, HISTORY_PROJECTION_VERSION, projectCanonicalEvent } from '@/lib/attendees/projections';
import { extractCourseSlug } from '@/server/repositories/skillsRepository';
import { isMongoDBEmail } from '@/server/repositories/attendeeRepository';
import { readCanonicalScope } from '@/lib/attendees/authority';
import { checkpointSourceDecisionDigest } from '@/lib/attendees/sourceDecisionDigest';

export const HISTORY_COLLECTIONS = ['attendeeIdentities', 'badgeDeliveries', 'attendeeParticipations', 'attendeeAchievements', 'attendeeProjectionStates'] as const;

/** Also used by reconciliation compensation: source references remain immutable through redirects. */
export async function historyReferenceDigest(db: Db, ids: ObjectId[], session?: import('mongodb').ClientSession): Promise<string> {
  const refs: unknown[] = [];
  for (const name of HISTORY_COLLECTIONS) {
    const documents = await db.collection(name).find({ $or: [
      { attendeeId: { $in: ids } }, { 'evidence.sourceAttendeeId': { $in: ids } },
      { 'observations.sourceAttendeeId': { $in: ids } }, { 'earned.ownerId': { $in: ids } },
      { 'earned.attributedAttendeeId': { $in: ids } },
    ] }, { session }).sort({ _id: 1 }).toArray();
    refs.push([name, documents]);
  }
  return digest(refs);
}

/**
 * Explicit fixture/staged backfill primitive, not wired to production refresh.
 * Atomic event checkpoint + idempotent source records. No external I/O inside transaction.
 * expectedDigest must come from a reviewed read of the event, never a blind retry.
 */
export async function ingestEventHistory(eventId: ObjectId, sources: IEarnedBadgeSource[], expectedDigest: string, targetDb?: Db, materialize?: { sessions?: IEvent['sessions'] }): Promise<void> {
  const db = targetDb ?? await getDb();
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      const event = await db.collection<IEvent>('events').findOne({ _id: eventId }, { session });
      if (!event) throw new Error('Event not found');
      if (eventHistoryDigest(event) !== expectedDigest) throw new Error('Stale event history input');
      if (materialize?.sessions) event.sessions = materialize.sessions;
      const attendees = await db.collection<IAttendee>('attendees').find({}, { session }).toArray();
      const resolve = canonicalResolver(attendees);
      const owners = new Map<string, Set<string>>();
      for (const person of attendees.filter(p => p.status !== 'merged')) for (const email of person.emails ?? []) {
        const key = emailKey(email);
        if (key) owners.set(key, new Set([...(owners.get(key) ?? []), person._id!.toHexString()]));
      }
      // Claim all referenced identity revisions to serialize ingestion against merges/compensation.
      const claimed = new Set<string>();
      const writes = new Map<string, import('mongodb').AnyBulkWriteOperation<import('mongodb').Document>[]>();
      const queueWrite = (collection: string, operation: import('mongodb').AnyBulkWriteOperation<import('mongodb').Document>) => {
        const operations = writes.get(collection) ?? []; operations.push(operation); writes.set(collection, operations);
      };
      const claim = async (id: ObjectId) => {
        const canonical = resolve(id);
        const key = canonical.toHexString();
        if (!claimed.has(key)) {
          const person = attendees.find(p => p._id!.equals(canonical))!;
          queueWrite('attendees', { updateOne: { filter: { _id: canonical, revision: person.revision ?? { $exists: false } }, update: { $inc: { revision: 1 } } } });
          person.revision = (person.revision ?? 0) + 1;
          claimed.add(key);
        }
        return canonical;
      };
      const provenance = event.zoomStats ? 'zoom' : event.attendeeListSource === 'imported' || event.attendeeListImported === true ? 'imported' : event.attendeeListSource === 'badge-derived' || event.attendeeListImported === false ? 'badge-derived' : 'unknown';
      const rosterGroups = new Map<string, IAttendeeParticipation>();
      const rank = { premium: 0, meaningful: 1, low: 2, registered: 3 };
      for (const row of event.eventAttendees ?? []) {
        const attendeeId = await claim(row.attendeeId);
        const key = attendeeId.toHexString();
        const engagement = row.engagement ?? 'registered';
        const current = rosterGroups.get(key) ?? { eventId, attendeeId, confirmed: provenance === 'imported' || provenance === 'zoom', active: true, engagement,
          evidence: [], revision: 0 };
        if (rank[engagement] < rank[current.engagement]) current.engagement = engagement;
        const sourceKey = `event:${eventId}:roster:${row.attendeeId}:${engagement}:${provenance}`;
        if (!current.evidence.some(e => e.sourceKey === sourceKey)) current.evidence.push({ sourceKey, source: provenance, sourceAttendeeId: row.attendeeId, engagement });
        rosterGroups.set(key, current);
      }
      // Preserve source evidence on repeated imports; current participation is a versioned projection.
      const previous = await db.collection<IAttendeeParticipation>('attendeeParticipations').find({ eventId }, { session }).toArray();
      for (const current of rosterGroups.values()) {
        const related = previous.filter(p => resolve(p.attendeeId).equals(current.attendeeId));
        const evidence = [...new Map([...related.flatMap(p => p.evidence), ...current.evidence].map(e => [e.sourceKey, e])).values()];
        queueWrite('attendeeParticipations', { updateOne: { filter: { eventId, attendeeId: current.attendeeId },
          update: { $set: { ...current, evidence, revision: Math.max(0, ...related.map(p => p.revision)) + 1 } }, upsert: true } });
      }
      // Retain removed observations, but never count an old roster projection as current attendance.
      for (const old of previous) if (!rosterGroups.has(resolve(old.attendeeId).toHexString()) || !old.attendeeId.equals(resolve(old.attendeeId))) {
        queueWrite('attendeeParticipations', { updateOne: { filter: { _id: old._id }, update: { $set: { confirmed: false, active: false, engagement: 'registered' }, $inc: { revision: 1 } } } });
      }
      const snapshot: IAttendeeProjectionState = { _id: eventId, version: HISTORY_PROJECTION_VERSION, inputDigest: expectedDigest,
        identityDigest: '', revision: 0, generatedAt: new Date(), mode: 'shadow', earned: [], issues: [] };
      const courseTemplates = new Map<string, Set<string>>();
      for (const source of sources) if (source.passed === true && source.templateId) {
        const slug = extractCourseSlug(source.coursePath);
        courseTemplates.set(slug, new Set([...(courseTemplates.get(slug) ?? []), source.templateId]));
      }
      const priorTemplatesByCourse = new Map<string, Set<string>>();
      const achievementsByDefinition = new Map<string, IAttendeeAchievement[]>();
      const sourceById = new Map<string, IEarnedBadgeSource>();
      for (const source of sources.filter(s => s.passed === true)) {
        const prior = sourceById.get(source.sourceId);
        if (prior && digest(prior) !== digest(source)) throw new Error('Conflicting duplicate earned source key');
        sourceById.set(source.sourceId, source);
      }
      const identities = await db.collection<IAttendeeIdentity>('attendeeIdentities').find({ sourceKey: { $in: [...sourceById.keys()].map(id => `skills:delivery:${id}`) } }, { session }).toArray();
      const identitiesByKey = new Map(identities.map(identity => [identity.sourceKey, identity]));
      const decisions = await db.collection<SourceIdentityDecision>(SOURCE_DECISIONS).find({ _id: { $in: identities.flatMap(identity => identity._id ? [identity._id] : []) } }, { session }).toArray();
      const decisionsById = new Map(decisions.map(decision => [String(decision._id), decision]));
      const deliveries = await db.collection<IBadgeDelivery>('badgeDeliveries').find({ sourceKey: { $in: [...sourceById.keys()].map(id => `skills:${id}`) } }, { session }).toArray();
      const deliveriesByKey = new Map(deliveries.map(delivery => [delivery.sourceKey, delivery]));
      const sourceByDeliveryId = new Map<string, IEarnedBadgeSource>();
      const dependencySourceIds = new Map<string, ObjectId>();
      for (const source of sourceById.values()) {
        if (source.passed !== true) continue; // runtime protection as well as the adapter's DB predicate
        const slug = extractCourseSlug(source.coursePath);
        const sessions = (event.sessions ?? []).filter(s => (s.badges ?? []).some(b => extractCourseSlug(b.link) === slug));
        if (!sessions.length) throw new Error('Earned source is outside event course scope');
        if (!source.sourceId.trim()) throw new Error('Missing stable earned source key');
        if (sessions.some(s => !s._id)) snapshot.issues.push({ sourceId: source.sourceId, code: 'missing-session-id' });
        const email = emailKey(source.email);
        const candidates = owners.get(email) ?? new Set<string>();
        let ownerId = candidates.size === 1 ? await claim(new ObjectId([...candidates][0])) : null;
        let state: IAttendeeIdentity['state'] = candidates.size > 1 ? 'conflict' : ownerId ? 'exact-email' : 'unresolved';
        // One observation per delivery: account IDs retain provenance, not assumed global ownership.
        const identityKey = `skills:delivery:${source.sourceId}`;
        const existingIdentity = identitiesByKey.get(identityKey);
        const reviewedSource = existingIdentity ? decisionsById.get(String(existingIdentity._id)) : undefined;
        if (reviewedSource) {
          const incomingIdentity = { provider: 'skills', sourceKey: identityKey, accountId: source.accountId, observedName: source.name, observedEmail: email } as IAttendeeIdentity;
          if (reviewedSource.sourceObservationDigest !== sourceObservationDigest(incomingIdentity)) throw new Error('Reviewed source observation changed');
          ownerId = reviewedSource.action === 'confirmed-person' && reviewedSource.attendeeId ? await claim(reviewedSource.attendeeId) : null;
          state = ownerId ? 'reviewed' : 'conflict';
          if (!ownerId) snapshot.issues.push({ sourceId: source.sourceId, code: `reviewed-${reviewedSource.action}` });
        }
        if (existingIdentity?.attendeeId && (!ownerId || !resolve(existingIdentity.attendeeId).equals(ownerId))) {
          throw new Error('Historical source ownership changed; reviewed resolution required');
        }
        const identityId = existingIdentity?._id ?? new ObjectId();
        dependencySourceIds.set(String(identityId), identityId);
        const identity: IAttendeeIdentity = { provider: 'skills', sourceKey: identityKey, accountId: source.accountId,
          observedName: source.name, observedEmail: email, attendeeId: ownerId, state };
        queueWrite('attendeeIdentities', { updateOne: { filter: { _id: identityId }, update: { $set: identity }, upsert: true } });
        const sourceKey = `skills:${source.sourceId}`;
        const delivery = deliveriesByKey.get(sourceKey);
        if (delivery && digest(delivery.source) !== digest({ ...source, email })) throw new Error('Earned source key changed; reviewed recovery required');
        const deliveryId = delivery?._id ?? new ObjectId();
        sourceByDeliveryId.set(String(deliveryId), source);
        queueWrite('badgeDeliveries', { updateOne: { filter: { _id: deliveryId }, update: { $setOnInsert: { sourceKey, source: { ...source, email }, identityId } }, upsert: true } });
        const conflicts = (event.badgeEmailConflicts ?? []).some(c => c.emails.some(e => emailKey(e) === email)) ||
          (event.badgeDuplicateReviewGroups ?? []).some(g => g.earners.some(e => e.emails.some(address => emailKey(address) === email)));
        const assignments = (event.badgeEarnerAssignments ?? []).filter(a => a.emails.some(e => emailKey(e) === email));
        const targets = new Set(assignments.map(a => a.attendeeId));
        let targetId = ownerId;
        let notOnRoster = false;
        if (targets.size > 1) {
          snapshot.issues.push({ sourceId: source.sourceId, code: 'contradictory-event-assignment' }); targetId = null;
        } else if (targets.size === 1) {
          const assigned = [...targets][0];
          notOnRoster = assigned === null;
          targetId = assigned ? await claim(new ObjectId(assigned)) : null;
        } else if (conflicts || (event.rejectedMatches ?? []).some(r => emailKey(r.earnerEmail) === email && ownerId?.equals(new ObjectId(r.attendeeId)))) {
          snapshot.issues.push({ sourceId: source.sourceId, code: 'unresolved-event-decision' }); targetId = null;
        }
        if (state === 'conflict') snapshot.issues.push({ sourceId: source.sourceId, code: 'email-ownership-conflict' });
        if (!source.templateId || (courseTemplates.get(slug)?.size ?? 0) > 1) {
          snapshot.issues.push({ sourceId: source.sourceId, code: !source.templateId ? 'missing-template-id' : 'conflicting-course-template' });
          continue;
        }
        if (!priorTemplatesByCourse.has(slug)) {
          const priorCourseSources = await db.collection<IBadgeDelivery>('badgeDeliveries').find({
            'source.coursePath': { $gte: `/learn/course/${slug}/`, $lt: `/learn/course/${slug}0` },
          }, { session, projection: { 'source.templateId': 1 } }).toArray();
          priorTemplatesByCourse.set(slug, new Set(priorCourseSources.flatMap(d => d.source.templateId ? [d.source.templateId] : [])));
        }
        const templates = priorTemplatesByCourse.get(slug)!;
        if ([...templates].some(template => template !== source.templateId)) {
          throw new Error('Course badge definition changed; reviewed resolution required');
        }
        templates.add(source.templateId);
        const definitionKey = `skills:template:${source.templateId}`;
        const sessionIds = sessions.flatMap(s => s._id ? [s._id] : []);
        const sourceIdentityKey = ownerId ? ownerId.toHexString() : source.accountId ? `skills:account:${source.accountId}` : email ? `skills:email:${email}` : identityKey;
        snapshot.earned.push({ deliveryId, definitionKey, badgeName: source.badgeName, sessionIds, ownerId,
          attributedAttendeeId: targetId, notOnRoster, sourceIdentityKey, staff: !!email && isMongoDBEmail(email) });
        // Global achievements belong to the identity owner only. Event-only assignments do not transfer ownership.
        if (ownerId) {
          const collection = db.collection<IAttendeeAchievement>('attendeeAchievements');
          if (!achievementsByDefinition.has(definitionKey)) achievementsByDefinition.set(definitionKey, await collection.find({ definitionKey }, { session }).toArray());
          const existing = achievementsByDefinition.get(definitionKey)!;
          const related = existing.filter(a => resolve(a.attendeeId).equals(ownerId));
          const observations = related.flatMap(a => a.observations);
          const key = `${deliveryId}:${eventId}`;
          if (!observations.some(o => `${o.deliveryId}:${o.eventId}` === key)) observations.push({ deliveryId, eventId, sessionIds,
            sourceAttendeeId: ownerId, attribution: 'exact-email', earnedAt: source.earnedAt });
          const unique = [...new Map(observations.map(o => [`${o.deliveryId}:${o.eventId}`, o])).values()];
          queueWrite('attendeeAchievements', { updateOne: { filter: { attendeeId: ownerId, definitionKey }, update: { $set: { badgeName: source.badgeName, observations: unique }, $inc: { revision: 1 } }, upsert: true } });
          const cached = existing.find(achievement => achievement.attendeeId.equals(ownerId));
          if (cached) cached.observations = unique;
          else existing.push({ attendeeId: ownerId, definitionKey, badgeName: source.badgeName, observations: unique, revision: 1 });
        }
      }
      for (const [collection, operations] of writes) {
        const result = await db.collection(collection).bulkWrite(operations, { session, ordered: true });
        if (collection === 'attendees' && result.modifiedCount !== claimed.size) throw new Error('Stale attendee history input');
      }
      snapshot.identityDependencies = {
        version: 1,
        attendeeIds: [...new Map([
          ...(event.eventAttendees ?? []).map(row => row.attendeeId),
          ...previous.flatMap(row => [row.attendeeId, ...row.evidence.map(evidence => evidence.sourceAttendeeId)]),
          ...snapshot.earned.flatMap(row => [row.ownerId, row.attributedAttendeeId].filter((id): id is ObjectId => !!id)),
          ...(event.badgeEarnerAssignments ?? []).flatMap(row => row.attendeeId ? [new ObjectId(row.attendeeId)] : []),
        ].map(id => [String(id), id])).values()],
        emails: [...new Set(sources.map(source => emailKey(source.email)).filter(Boolean))],
        sourceIdentityIds: [...dependencySourceIds.values()],
      };
      snapshot.identityDigest = checkpointIdentityDigest(snapshot, attendees);
      const allSourceDecisions = await db.collection<SourceIdentityDecision>(SOURCE_DECISIONS).find({}, { session }).toArray();
      const policyDigest = checkpointSourceDecisionDigest(snapshot, allSourceDecisions);
      if (policyDigest) snapshot.sourceDecisionDigest = policyDigest;
      const checkpoint = await db.collection<IAttendeeProjectionState>('attendeeProjectionStates').findOne({ _id: eventId }, { session });
      snapshot.revision = (checkpoint?.revision ?? 0) + 1;
      if (materialize) {
        const incomingDeliveries = new Set(snapshot.earned.map(o => String(o.deliveryId)));
        if (checkpoint?.earned.some(o => !incomingDeliveries.has(String(o.deliveryId)))) {
          throw new Error('Previously retained earned sources disappeared; reviewed recovery required');
        }
        if (snapshot.issues.length) throw new Error('Canonical refresh blocked by unresolved source or attribution issues');
        if (!snapshot.earned.length && (event.report?.attendees?.totalBadges ?? 0) > 0) {
          throw new Error('Historical no-source badge totals require reviewed archival disposition');
        }
        // Atomic history + compatibility output. An error rolls both back.
        snapshot.inputDigest = eventHistoryDigest(event);
        const projection = projectCanonicalEvent(event, [...rosterGroups.values()], snapshot, attendees);
        event.eventAttendees = projection.compatibility.eventAttendees;
        event.report = { ...event.report, attendees: projection.compatibility.attendees } as IEvent['report'];
        const users = new Map<string, { name: string; emails: Set<string>; definitions: Map<string, string> }>();
        for (const observation of snapshot.earned.filter(o => !o.staff)) {
          const delivery = sourceByDeliveryId.get(String(observation.deliveryId));
          if (!delivery) continue;
          const key = observation.ownerId ? String(observation.ownerId) : observation.sourceIdentityKey;
          const user = users.get(key) ?? { name: delivery.name, emails: new Set<string>(), definitions: new Map<string, string>() };
          user.emails.add(emailKey(delivery.email)); user.definitions.set(observation.definitionKey, observation.badgeName); users.set(key, user);
        }
        event.badgedUsers = [...users.values()].map(u => ({ name: u.name, emails: [...u.emails], badges: [...u.definitions.values()] }));
        snapshot.inputDigest = eventHistoryDigest(event);
        await db.collection<IEvent>('events').updateOne({ _id: eventId }, { $set: {
          sessions: event.sessions, eventAttendees: event.eventAttendees, report: event.report, badgedUsers: event.badgedUsers,
        } }, { session });
      }
      await db.collection<IAttendeeProjectionState>('attendeeProjectionStates').replaceOne({ _id: eventId }, snapshot, { upsert: true, session });
      // Serialize with concurrent event writes, even writers that do not yet increment identity revisions.
      await db.collection<IEvent>('events').updateOne({ _id: eventId }, { $inc: { attendeeIdentityRevision: 1 } }, { session });
    });
  } finally { await session.endSession(); }
}

export async function getCanonicalEventComparison(eventId: ObjectId, presenter?: string, targetDb?: Db) {
  const scope = await readCanonicalScope({ _id: eventId }, presenter, targetDb);
  return scope.projections[0] ?? null;
}

export async function getCanonicalScopeComparison(eventIds: ObjectId[], presenter?: string) {
  const scope = await readCanonicalScope({ _id: { $in: eventIds } }, presenter);
  return { events: scope.projections, metrics: scope.metrics };
}

/** Read-only shadow projection. Does not persist planAttendees or rewrite published reports. */
export async function getCanonicalPlanComparison(planId: ObjectId) {
  const db = await getDb();
  const plan = await db.collection<IEnablementPlan>('enablementPlans').findOne({ _id: planId });
  if (!plan) return null;
  const scope = await getCanonicalScopeComparison(plan.eventIds);
  return { ...scope, legacy: { rosterPeople: plan.planAttendees?.length ?? 0,
    badgedRosterPeople: plan.planAttendees?.filter(a => a.badges.length > 0).length ?? 0 },
    explanation: 'Legacy plan rosters may include badge-derived/unknown attendance and display-name badge deduplication. Canonical unique participants require confirmed provenance; all differences need review before cutover.' };
}

export async function getCanonicalStatsComparison(fiscalYear: string, quarter?: string, presenter?: string) {
  const db = await getDb();
  const events = await db.collection<IEvent>('events').find({ 'period.fiscalYear': fiscalYear,
    ...(quarter && quarter !== 'All' ? { 'period.quarter': quarter } : {}),
    ...(presenter && presenter !== 'All' ? { 'sessions.presenter.name': presenter } : {}) }).toArray();
  const scope = await getCanonicalScopeComparison(events.map(e => e._id!), presenter === 'All' ? undefined : presenter);
  return { ...scope, legacyAttendanceOccurrences: events.reduce((sum, e) => sum + (e.report?.attendees?.total ?? 0), 0),
    labels: { attendanceOccurrences: 'Attendance occurrences', uniqueParticipants: 'Unique confirmed participants',
      totalBadges: 'Distinct person/badge achievements', uniqueEarners: 'Distinct badge-link earner identities (includes unresolved)' } };
}

export async function getCanonicalAttendeeHistory(id: ObjectId) {
  const db = await getDb();
  const attendees = await db.collection<IAttendee>('attendees').find().toArray();
  const resolve = canonicalResolver(attendees);
  const canonical = resolve(id);
  const aliases = attendees.filter(a => resolve(a._id!).equals(canonical)).map(a => a._id!);
  const achievements = await db.collection<IAttendeeAchievement>('attendeeAchievements').find({ attendeeId: { $in: aliases } }).toArray();
  const participations = await db.collection<IAttendeeParticipation>('attendeeParticipations').find({ attendeeId: { $in: aliases } }).toArray();
  const definitions = new Map<string, { definitionKey: string; name: string; earnedAt: string | null; eventIds: string[] }>();
  for (const achievement of achievements) {
    const prior = definitions.get(achievement.definitionKey);
    const dates = [...achievement.observations.flatMap(o => o.earnedAt instanceof Date && Number.isFinite(o.earnedAt.getTime()) ? [o.earnedAt.toISOString()] : []), ...(prior?.earnedAt ? [prior.earnedAt] : [])].sort();
    definitions.set(achievement.definitionKey, { definitionKey: achievement.definitionKey, name: achievement.badgeName,
      earnedAt: dates[0] ?? null, eventIds: [...new Set([...(prior?.eventIds ?? []), ...achievement.observations.map(o => o.eventId.toHexString())])] });
  }
  const identities = await db.collection<IAttendeeIdentity>('attendeeIdentities').find({ attendeeId: { $in: aliases } }).toArray();
  const eventIds = [...new Set([...participations.map(p => p.eventId.toHexString()), ...achievements.flatMap(a => a.observations.map(o => o.eventId.toHexString()))])];
  const events = await db.collection<IEvent>('events').find({ _id: { $in: eventIds.map(value => new ObjectId(value)) } }).sort({ 'period.date': -1 }).toArray();
  const snapshots = await db.collection<IAttendeeProjectionState>('attendeeProjectionStates').find({ _id: { $in: events.map(e => e._id!) } }).toArray();
  const timeline = events.map(event => {
    const participation = participations.filter(p => p.active && p.eventId.equals(event._id!));
    const snapshot = snapshots.find(s => s._id!.equals(event._id!));
    const state = !snapshot ? 'missing' : snapshot.inputDigest !== eventHistoryDigest(event) || snapshot.identityDigest !== checkpointIdentityDigest(snapshot, attendees) ? 'stale' : snapshot.issues.length ? 'issues' : 'ready';
    return { eventId: event._id!.toHexString(), name: event.name, date: event.period?.date ?? null,
      participation: participation.some(p => p.confirmed) ? 'confirmed' : participation.length ? 'unconfirmed-roster' : 'not-on-roster',
      badges: [...definitions.values()].filter(d => d.eventIds.includes(event._id!.toHexString())).map(d => d.name), state };
  });
  return { canonicalId: canonical.toHexString(), requestedId: id.toHexString(),
    sourceAccounts: [...new Set(identities.flatMap(i => i.accountId ? [`${i.provider}:${i.accountId}`] : []))], timeline,
    achievements: [...definitions.values()].sort((a, b) => (b.earnedAt ?? '').localeCompare(a.earnedAt ?? '') || a.definitionKey.localeCompare(b.definitionKey)),
    participationCount: new Set(participations.filter(p => p.confirmed && p.active).map(p => p.eventId.toHexString())).size,
    mode: 'shadow' as const };
}
