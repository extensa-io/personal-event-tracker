import { isDeepStrictEqual } from 'node:util';
import { reviewDigest } from '@/lib/attendees/reviewCandidates';
import { ObjectId, type ClientSession, type WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import type { IAttendee, IAttendeeMergePreview } from '@/server/models/attendee';
import type { IEvent, IEventAttendee } from '@/server/models/event';
import type { IEnablementPlan, IPlanAttendee } from '@/server/models/enablementPlan';
import { historyReferenceDigest, HISTORY_COLLECTIONS } from '@/server/repositories/attendeeHistoryRepository';

const ATTENDEES = 'attendees';
const EVENTS = 'events';
const PLANS = 'enablementPlans';
const CHANGES = 'attendeeIdentityChanges';

export class IdentityReconciliationError extends Error {
  constructor(public readonly code: 'NOT_FOUND' | 'NO_EMAIL_OVERLAP' | 'CONFLICT' | 'STALE' | 'ALREADY_APPLIED' | 'INVALID', message: string) {
    super(message);
    this.name = 'IdentityReconciliationError';
  }
}

export interface MergeAttendeesInput {
  attendeeIds: string[];
  expectedRevisions?: Record<string, number>;
  idempotencyKey: string;
  actorId: string;
  reason: string;
  /** Internal reviewed operation, verified transactionally against a pending preview. */
  reviewId?: string;
  session?: ClientSession;
}

type IdentityChange = {
  _id?: ObjectId;
  idempotencyKey: string;
  type: 'email-overlap-merge' | 'compensating-split';
  canonicalId: ObjectId;
  sourceIds: ObjectId[];
  before: IAttendee[];
  beforeEvents: { _id: ObjectId; snapshot: Partial<IEvent> }[];
  afterEvents: { _id: ObjectId; snapshot: Partial<IEvent> }[];
  beforePlans: { _id: ObjectId; planAttendees?: IPlanAttendee[] }[];
  afterPlans: { _id: ObjectId; planAttendees?: IPlanAttendee[] }[];
  afterRevisionById: Record<string, number>;
  actorId: string;
  reason: string;
  createdAt: Date;
  compensatedBy?: string;
  requestFingerprint: string;
  /** Source history references stay immutable and resolve via redirects. */
  historyDigest?: string;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function stableId(a: ObjectId, b: ObjectId): number {
  return a.toHexString().localeCompare(b.toHexString());
}

function dedupeRoster(rows: IEventAttendee[], componentIds: Set<string>, canonicalId: ObjectId): IEventAttendee[] {
  const order = { premium: 0, meaningful: 1, low: 2, registered: 3 };
  const unique = new Map<string, IEventAttendee>();
  for (const row of rows ?? []) {
    const id = componentIds.has(row.attendeeId.toString()) ? canonicalId.toHexString() : row.attendeeId.toString();
    const current = unique.get(id);
    if (!current || order[row.engagement] < order[current.engagement]) {
      unique.set(id, { ...row, attendeeId: new ObjectId(id) });
    }
  }
  return [...unique.values()];
}

function dedupeBy<T>(values: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return values.filter(item => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function getComponent(db: Awaited<ReturnType<typeof getDb>>, requestedIds: ObjectId[], session?: ClientSession) {
  const all = await db.collection<IAttendee>(ATTENDEES).find({}, { session }).toArray();
  const byId = new Map(all.map(item => [item._id!.toHexString(), item]));
  const active = all.filter(item => item.status !== 'merged');
  const byEmail = new Map<string, ObjectId[]>();
  for (const attendee of active) {
    for (const email of attendee.emails ?? []) {
      const normalized = normalizeEmail(email);
      if (!normalized) continue;
      byEmail.set(normalized, [...(byEmail.get(normalized) ?? []), attendee._id!]);
    }
  }

  const resolved = requestedIds.map(id => {
    let current = id;
    const seen = new Set<string>();
    while (true) {
      const key = current.toHexString();
      if (seen.has(key)) throw new IdentityReconciliationError('CONFLICT', `Redirect cycle detected at ${key}`);
      seen.add(key);
      const doc = byId.get(key);
      if (!doc) throw new IdentityReconciliationError('NOT_FOUND', `Attendee ${key} does not exist`);
      if (doc.status !== 'merged') return doc;
      if (!doc.mergedInto) throw new IdentityReconciliationError('CONFLICT', `Merged attendee ${key} has no redirect`);
      current = doc.mergedInto;
    }
  });

  const selected = new Set(resolved.map(doc => doc._id!.toHexString()));
  const queue = [...selected];
  while (queue.length) {
    const id = queue.pop()!;
    const attendee = byId.get(id)!;
    for (const email of attendee.emails ?? []) {
      for (const owner of byEmail.get(normalizeEmail(email)) ?? []) {
        const key = owner.toHexString();
        if (!selected.has(key)) {
          selected.add(key);
          queue.push(key);
        }
      }
    }
  }
  return [...selected].map(id => byId.get(id)!).sort((a, b) => stableId(a._id!, b._id!));
}

async function findBlockers(
  db: Awaited<ReturnType<typeof getDb>>,
  componentIds: Set<string>,
  canonicalId: ObjectId,
  session?: ClientSession,
): Promise<{ blockers: string[]; affectedEvents: WithId<IEvent>[] }> {
  const stringIds = [...componentIds];
  const objectIds = stringIds.map(id => new ObjectId(id));
  const events = await db.collection<IEvent>(EVENTS).find({ $or: [
    { 'eventAttendees.attendeeId': { $in: [...objectIds, ...stringIds] } },
    ...['possibleMatches.attendeeId', 'badgeEmailConflicts.attendeeId', 'badgeDuplicateReviewGroups.attendeeId',
      'badgeDuplicateReviewGroups.earners.assignedAttendeeId', 'rejectedMatches.attendeeId', 'badgeEarnerAssignments.attendeeId']
      .map(path => ({ [path]: { $in: stringIds } })),
  ] }, { session }).toArray();
  const affectedEvents = events.filter(event => {
    const roster = (event.eventAttendees ?? []).some(row => componentIds.has(row.attendeeId.toString()));
    const stringRefs = [
      ...(event.possibleMatches ?? []).map(row => row.attendeeId),
      ...(event.badgeEmailConflicts ?? []).map(row => row.attendeeId),
      ...(event.badgeDuplicateReviewGroups ?? []).flatMap(group => [group.attendeeId, ...group.earners.map(earner => earner.assignedAttendeeId).filter((id): id is string => !!id)]),
      ...(event.rejectedMatches ?? []).map(row => row.attendeeId),
      ...(event.badgeEarnerAssignments ?? []).flatMap(row => row.attendeeId ? [row.attendeeId] : []),
    ];
    return roster || stringRefs.some(id => componentIds.has(id));
  });
  const blockers: string[] = [];
  const profiles = await db.collection<IAttendee>(ATTENDEES).find({ _id: { $in: [...componentIds].map(id => new ObjectId(id)) } }, { session }).toArray();
  const denials = await db.collection('attendeeIdentityDenials').find({ attendeeIds: { $in: [...componentIds].map(id => new ObjectId(id)) } }, { session }).toArray();
  for (const denial of denials) {
    const targets = (denial.attendeeIds as ObjectId[]).filter(id => componentIds.has(id.toHexString()));
    if (targets.length > 1 || targets.length && profiles.some(profile => !targets.some(id => id.equals(profile._id!)) && profile.emails.some(email => (denial.emails as string[]).includes(normalizeEmail(email))))) {
      blockers.push('A global different-people decision blocks this merge');
    } else if (targets.length) {
      blockers.push('A selected profile has a durable global rejection. Reviewed rejection-reference migration is required before merging it.');
    }
  }
  for (const event of affectedEvents) {
    const assignments = event.badgeEarnerAssignments ?? [];
    const assignedByIdentity = new Map<string, Set<string>>();
    for (const assignment of assignments) {
      const identity = (assignment.emails ?? []).map(normalizeEmail).filter(Boolean).sort().join('|');
      if (!identity) continue;
      const target = assignment.attendeeId ?? 'null';
      assignedByIdentity.set(identity, new Set([...(assignedByIdentity.get(identity) ?? []), target]));
    }
    if ([...assignedByIdentity.values()].some(targets => targets.size > 1)) {
      blockers.push(`Event ${event._id} has contradictory badge-earner assignments for the merged identities`);
    }
    const duplicateGroupTargets = new Map<string, Set<string>>();
    for (const group of event.badgeDuplicateReviewGroups ?? []) {
      for (const earner of group.earners ?? []) {
        const identity = (earner.emails ?? []).map(normalizeEmail).filter(Boolean).sort().join('|');
        if (!identity) continue;
        const target = earner.assignedAttendeeId ?? group.attendeeId;
        duplicateGroupTargets.set(identity, new Set([...(duplicateGroupTargets.get(identity) ?? []), target]));
      }
    }
    if ([...duplicateGroupTargets.values()].some(targets => targets.size > 1)) {
      blockers.push(`Event ${event._id} has contradictory duplicate-earner attribution decisions`);
    }

    const rejected = event.rejectedMatches ?? [];
    for (const denial of rejected) {
      if (!componentIds.has(denial.attendeeId)) continue;
      const rejectedId = new ObjectId(denial.attendeeId);
      const resolvedRejected = componentIds.has(rejectedId.toHexString()) ? canonicalId.toHexString() : rejectedId.toHexString();
      const contradicted = assignments.some(assignment =>
        (assignment.emails ?? []).some(email => normalizeEmail(email) === normalizeEmail(denial.earnerEmail)) &&
        assignment.attendeeId !== null &&
        (componentIds.has(assignment.attendeeId) ? canonicalId.toHexString() : assignment.attendeeId) === resolvedRejected
      );
      if (contradicted) blockers.push(`Event ${event._id} has a badge assignment contradicting a rejected identity decision`);
    }
  }
  return { blockers: [...new Set(blockers)], affectedEvents };
}

async function planImpact(db: Awaited<ReturnType<typeof getDb>>, componentIds: Set<string>, session?: ClientSession) {
  const ids = [...componentIds];
  const plans = await db.collection<IEnablementPlan>(PLANS).find({
    'planAttendees.attendeeId': { $in: [...ids, ...ids.map(id => new ObjectId(id))] },
  }, { session }).toArray();
  return plans.filter(plan => (plan.planAttendees ?? []).some(row => componentIds.has(row.attendeeId.toString())));
}

export async function resolveCanonicalAttendeeId(input: string | ObjectId): Promise<ObjectId> {
  const db = await getDb();
  let current = typeof input === 'string' ? new ObjectId(input) : input;
  const seen = new Set<string>();
  while (true) {
    const key = current.toHexString();
    if (seen.has(key)) throw new IdentityReconciliationError('CONFLICT', `Redirect cycle detected at ${key}`);
    seen.add(key);
    const attendee = await db.collection<IAttendee>(ATTENDEES).findOne({ _id: current });
    if (!attendee) throw new IdentityReconciliationError('NOT_FOUND', `Attendee ${key} does not exist`);
    if (attendee.status !== 'merged') return current;
    if (!attendee.mergedInto) throw new IdentityReconciliationError('CONFLICT', `Merged attendee ${key} has no redirect`);
    current = attendee.mergedInto;
  }
}

export async function previewEmailOverlapMerge(attendeeIds: (string | ObjectId)[], reviewed = false): Promise<IAttendeeMergePreview> {
  if (attendeeIds.length < 2) throw new IdentityReconciliationError('INVALID', 'Select at least two attendee profiles');
  const db = await getDb();
  const requested = attendeeIds.map(id => typeof id === 'string' ? new ObjectId(id) : id);
  const component = await getComponent(db, requested);
  if (component.length < 2 || (!reviewed && !hasEmailOverlap(component))) throw new IdentityReconciliationError('NO_EMAIL_OVERLAP', 'Profiles do not have exact normalized email overlap');
  const canonicalId = component[0]._id!;
  const componentIds = new Set(component.map(doc => doc._id!.toHexString()));
  const [{ blockers, affectedEvents }, plans] = await Promise.all([
    findBlockers(db, componentIds, canonicalId),
    planImpact(db, componentIds),
  ]);
  let affectedHistoryRecords = 0;
  const historyIds = component.map(doc => doc._id!);
  for (const collection of HISTORY_COLLECTIONS) {
    affectedHistoryRecords += await db.collection(collection).countDocuments({ $or: [
      { attendeeId: { $in: historyIds } }, { 'evidence.sourceAttendeeId': { $in: historyIds } },
      { 'observations.sourceAttendeeId': { $in: historyIds } }, { 'earned.ownerId': { $in: historyIds } },
      { 'earned.attributedAttendeeId': { $in: historyIds } },
    ] });
  }
  const aliases = [...new Set(component.flatMap(doc => (doc.emails ?? []).map(normalizeEmail)).filter(Boolean))].sort();
  return {
    attendeeIds: component.map(doc => doc._id!),
    canonicalId,
    aliases,
    affectedEvents: affectedEvents.length,
    affectedPlans: plans.length,
    affectedHistoryRecords,
    blockers,
    revisionById: Object.fromEntries(component.map(doc => [doc._id!.toHexString(), doc.revision ?? 0])),
    impactDigest: reviewDigest({ events: affectedEvents, plans }),
  };
}

function hasEmailOverlap(component: WithId<IAttendee>[]): boolean {
  const seen = new Set<string>();
  for (const attendee of component) {
    for (const raw of attendee.emails ?? []) {
      const email = normalizeEmail(raw);
      if (!email) continue;
      if (seen.has(email)) return true;
      seen.add(email);
    }
  }
  return false;
}

function mergeProfile(component: WithId<IAttendee>[], canonical: WithId<IAttendee>): IAttendee {
  const emails = [...new Set(component.flatMap(doc => (doc.emails ?? []).map(normalizeEmail)).filter(Boolean))].sort();
  const aliasMap = new Map<string, IAttendee['emailAliases'] extends (infer T)[] | undefined ? T : never>();
  for (const attendee of component) {
    for (const alias of attendee.emailAliases ?? []) aliasMap.set(normalizeEmail(alias.email), { ...alias, email: normalizeEmail(alias.email) });
    for (const email of attendee.emails ?? []) {
      const normalized = normalizeEmail(email);
      if (!aliasMap.has(normalized)) aliasMap.set(normalized, {
        email: normalized,
        method: component.length > 1 ? 'exact-email-overlap' : 'import',
        evidenceId: component.length > 1 ? component.map(item => item._id!.toHexString()).join(':') : undefined,
        confirmedAt: new Date(),
      });
    }
  }
  return {
    ...canonical,
    status: 'active',
    emails,
    emailAliases: [...aliasMap.values()],
    nameVariants: [...new Set(component.flatMap(doc => [doc.name, ...(doc.nameVariants ?? [])]).filter(Boolean))],
    revision: (canonical.revision ?? 0) + 1,
    updatedAt: new Date(),
  };
}

const EVENT_IDENTITY_FIELDS = ['eventAttendees', 'possibleMatches', 'badgeEmailConflicts', 'badgeDuplicateReviewGroups', 'rejectedMatches', 'badgeEarnerAssignments', 'attendeeIdentityRevision'] as const;

function eventIdentitySnapshot(event: Partial<IEvent>): Partial<IEvent> {
  return Object.fromEntries(EVENT_IDENTITY_FIELDS.filter(field => Object.prototype.hasOwnProperty.call(event, field)).map(field => [field, event[field]])) as Partial<IEvent>;
}

function transformEvent(event: WithId<IEvent>, componentIds: Set<string>, canonicalId: ObjectId): Partial<IEvent> {
  const eventAttendees = dedupeRoster(event.eventAttendees ?? [], componentIds, canonicalId);
  const possibleMatches = dedupeBy((event.possibleMatches ?? []).map(row => componentIds.has(row.attendeeId)
    ? { ...row, attendeeId: canonicalId.toHexString() }
    : row), row => `${row.attendeeId}|${(row.badgedUserEmails ?? []).map(normalizeEmail).sort().join('|')}`);
  const badgeEmailConflicts = dedupeBy((event.badgeEmailConflicts ?? []).map(row => componentIds.has(row.attendeeId)
    ? { ...row, attendeeId: canonicalId.toHexString(), conflicts: row.conflicts.map(conflict => ({ ...conflict, ownedBy: componentIds.has(conflict.ownedBy) ? canonicalId.toHexString() : conflict.ownedBy })) }
    : row), row => `${row.attendeeId}|${(row.emails ?? []).map(normalizeEmail).sort().join('|')}`);
  const badgeDuplicateReviewGroups = dedupeBy((event.badgeDuplicateReviewGroups ?? []).map(group => ({
    ...group,
    attendeeId: componentIds.has(group.attendeeId) ? canonicalId.toHexString() : group.attendeeId,
    earners: dedupeBy(group.earners.map(earner => ({
      ...earner,
      ...(earner.assignedAttendeeId && componentIds.has(earner.assignedAttendeeId)
        ? { assignedAttendeeId: canonicalId.toHexString() }
        : {}),
    })), earner => (earner.emails ?? []).map(normalizeEmail).sort().join('|')),
  })), group => group.attendeeId);
  const rejectedMatches = dedupeBy((event.rejectedMatches ?? []).map(row => componentIds.has(row.attendeeId)
    ? { ...row, attendeeId: canonicalId.toHexString(), earnerEmail: normalizeEmail(row.earnerEmail) }
    : row), row => `${row.attendeeId}|${normalizeEmail(row.earnerEmail)}`);
  const assignments = dedupeBy((event.badgeEarnerAssignments ?? []).map(row => componentIds.has(row.attendeeId ?? '')
    ? { ...row, attendeeId: canonicalId.toHexString(), emails: [...new Set((row.emails ?? []).map(normalizeEmail))].sort() }
    : row), row => `${(row.emails ?? []).map(normalizeEmail).sort().join('|')}|${row.attendeeId ?? 'null'}`);
  const patches: Partial<IEvent> = {
    attendeeIdentityRevision: (event.attendeeIdentityRevision ?? 0) + 1,
  };
  if (event.eventAttendees !== undefined) patches.eventAttendees = eventAttendees;
  if (event.possibleMatches !== undefined) patches.possibleMatches = possibleMatches;
  if (event.badgeEmailConflicts !== undefined) patches.badgeEmailConflicts = badgeEmailConflicts;
  if (event.badgeDuplicateReviewGroups !== undefined) patches.badgeDuplicateReviewGroups = badgeDuplicateReviewGroups;
  if (event.rejectedMatches !== undefined) patches.rejectedMatches = rejectedMatches;
  if (event.badgeEarnerAssignments !== undefined) patches.badgeEarnerAssignments = assignments;
  return patches;
}

function transformPlan(plan: WithId<IEnablementPlan>, componentIds: Set<string>, canonical: WithId<IAttendee>, emails: string[], eventLocations: Map<string, boolean>): Partial<IEnablementPlan> {
  const relevant = (plan.planAttendees ?? []).filter(row => componentIds.has(row.attendeeId.toString()));
  const untouched = (plan.planAttendees ?? []).filter(row => !componentIds.has(row.attendeeId.toString()));
  if (!relevant.length) return {};
  const eventIds = [...new Map(relevant.flatMap(row => row.eventIds).map(id => [id.toHexString(), id])).values()];
  const badges = [...new Set(relevant.flatMap(row => row.badges))];
  const eventCount = eventIds.length;
  const badgeCount = badges.length;
  const merged: IPlanAttendee = {
    ...relevant[0],
    attendeeId: canonical._id!,
    name: canonical.name,
    email: emails[0] ?? '',
    eventIds,
    badges,
    score: (eventCount ? 1 + eventCount : 0) + (badgeCount ? 2 + badgeCount : 0),
    hybrid: (() => {
      const locations = eventIds.map(id => eventLocations.get(id.toHexString())).filter((value): value is boolean => value !== undefined);
      return locations.length === eventIds.length
        ? locations.includes(true) && locations.includes(false)
        : relevant.some(row => row.hybrid);
    })(),
  };
  return { planAttendees: [...untouched, merged].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
}

async function updateEventReferences(
  db: Awaited<ReturnType<typeof getDb>>,
  events: WithId<IEvent>[],
  componentIds: Set<string>,
  canonicalId: ObjectId,
  session: ClientSession,
) {
  const collection = db.collection<IEvent>(EVENTS);
  for (const event of events) {
    const expected = event.attendeeIdentityRevision;
    const filter = expected === undefined
      ? { _id: event._id, attendeeIdentityRevision: { $exists: false } }
      : { _id: event._id, attendeeIdentityRevision: expected };
    const result = await collection.updateOne(
      filter,
      { $set: transformEvent(event, componentIds, canonicalId) },
      { session },
    );
    if (result.modifiedCount !== 1) throw new IdentityReconciliationError('STALE', `Event ${event._id} changed during reconciliation`);
  }
}

export async function mergeAttendees(input: MergeAttendeesInput): Promise<ObjectId> {
  if (!input.idempotencyKey.trim() || !input.actorId.trim() || !input.reason.trim()) {
    throw new IdentityReconciliationError('INVALID', 'Idempotency key, actor, and reason are required');
  }
  if (input.attendeeIds.length < 2) throw new IdentityReconciliationError('INVALID', 'At least two attendee IDs are required');
  const requested = input.attendeeIds.map(id => new ObjectId(id));
  const requestFingerprint = JSON.stringify({
    attendeeIds: [...new Set(requested.map(id => id.toHexString()))].sort(),
    actorId: input.actorId,
    reason: input.reason,
    ...(input.reviewId ? { reviewId: input.reviewId } : {}),
  });
  const db = await getDb();
  const client = db.client;
  const session = input.session ?? client.startSession();
  try {
    let resultId: ObjectId | undefined;
    const execute = async () => {
      const existing = await db.collection<IdentityChange>(CHANGES).findOne({ idempotencyKey: input.idempotencyKey }, { session });
      if (existing) {
        if (existing.type !== 'email-overlap-merge' || existing.requestFingerprint !== requestFingerprint) {
          throw new IdentityReconciliationError('ALREADY_APPLIED', 'Idempotency key was used for a different operation');
        }
        resultId = existing.canonicalId;
        return;
      }
      if (input.reviewId) {
        const review = await db.collection('attendeeIdentityReviews').findOne({ _id: new ObjectId(input.reviewId), status: 'pending', action: 'same-person', actorId: input.actorId }, { session });
        if (!review || !isDeepStrictEqual(review.mergePreview?.revisionById, input.expectedRevisions) || !isDeepStrictEqual([...(review.selectedAttendeeIds as string[])].sort(), [...input.attendeeIds].sort())) {
          throw new IdentityReconciliationError('INVALID', 'A current approved review preview is required');
        }
      }
      const component = await getComponent(db, requested, session);
      if (component.length < 2 || (!input.reviewId && !hasEmailOverlap(component))) throw new IdentityReconciliationError('NO_EMAIL_OVERLAP', 'Profiles do not have exact normalized email overlap');
      const componentIds = new Set(component.map(doc => doc._id!.toHexString()));
      const expectedRevisions = input.expectedRevisions ?? {};
      for (const doc of component) {
        const id = doc._id!.toHexString();
        if (expectedRevisions[id] === undefined) throw new IdentityReconciliationError('INVALID', `Preview revision is required for attendee ${id}`);
        if ((doc.revision ?? 0) !== expectedRevisions[id]) throw new IdentityReconciliationError('STALE', `Attendee ${id} revision changed`);
      }
      const canonical = component[0];
      const { blockers, affectedEvents } = await findBlockers(db, componentIds, canonical._id!, session);
      if (blockers.length) throw new IdentityReconciliationError('CONFLICT', blockers.join('; '));
      const plans = await planImpact(db, componentIds, session);
      if (input.reviewId) {
        const reviewed = await db.collection('attendeeIdentityReviews').findOne({ _id: new ObjectId(input.reviewId) }, { session });
        if (reviewed?.mergePreview?.impactDigest !== reviewDigest({ events: affectedEvents, plans })) {
          throw new IdentityReconciliationError('STALE', 'Event/plan impact changed since preview');
        }
      }
      const merged = mergeProfile(component, canonical);
      if (input.reviewId) merged.emailAliases = merged.emailAliases?.map(alias => ({ ...alias, method: 'manual', evidenceId: input.reviewId, confirmedBy: input.actorId }));
      const beforeEvents = affectedEvents.map(event => ({ _id: event._id!, snapshot: eventIdentitySnapshot(event) }));
      const afterEvents = affectedEvents.map(event => ({ _id: event._id!, snapshot: eventIdentitySnapshot(transformEvent(event, componentIds, canonical._id!)) }));
      const beforePlans = plans.map(plan => ({ _id: plan._id!, ...(plan.planAttendees !== undefined ? { planAttendees: plan.planAttendees } : {}) }));

      // Release unique multikey aliases from obsolete owners before the survivor claims them.
      for (const old of component.slice(1)) {
        const result = await db.collection<IAttendee>(ATTENDEES).updateOne(
          { _id: old._id, status: { $ne: 'merged' }, revision: old.revision ?? { $exists: false } },
          { $set: { emails: [], status: 'merged', mergedInto: canonical._id, revision: (old.revision ?? 0) + 1, updatedAt: new Date() } },
          { session },
        );
        if (result.modifiedCount !== 1) throw new IdentityReconciliationError('STALE', `Attendee ${old._id} changed during reconciliation`);
      }
      const canonicalResult = await db.collection<IAttendee>(ATTENDEES).updateOne(
        { _id: canonical._id, revision: canonical.revision ?? { $exists: false } },
        { $set: merged },
        { session },
      );
      if (canonicalResult.modifiedCount !== 1) throw new IdentityReconciliationError('STALE', `Attendee ${canonical._id} changed during reconciliation`);

      await updateEventReferences(db, affectedEvents, componentIds, canonical._id!, session);
      const afterPlans: IdentityChange['afterPlans'] = [];
      for (const plan of plans) {
        const referencedEventIds = [...new Set((plan.planAttendees ?? []).filter(row => componentIds.has(row.attendeeId.toString())).flatMap(row => row.eventIds.map(id => id.toHexString())))].map(id => new ObjectId(id));
        const referencedEvents = referencedEventIds.length
          ? await db.collection<IEvent>(EVENTS).find({ _id: { $in: referencedEventIds } }, { session, projection: { location: 1 } }).toArray()
          : [];
        const eventLocations = new Map(referencedEvents.map(event => [event._id!.toHexString(), event.location.virtual]));
        const patch = transformPlan(plan, componentIds, { ...canonical, ...merged, _id: canonical._id } as WithId<IAttendee>, merged.emails, eventLocations);
        afterPlans.push({ _id: plan._id!, ...(patch.planAttendees !== undefined ? { planAttendees: patch.planAttendees } : {}) });
        const changed = await db.collection<IEnablementPlan>(PLANS).updateOne({ _id: plan._id }, { $set: patch }, { session });
        // A plan referencing only the survivor can already have the exact target
        // projection. A matched no-op is success, not a concurrency conflict.
        // Transaction snapshot/write conflicts still protect concurrent changes.
        if (changed.matchedCount !== 1) throw new IdentityReconciliationError('STALE', `Plan ${plan._id} changed during reconciliation`);
      }
      const afterRevisionById: Record<string, number> = { [canonical._id!.toHexString()]: (canonical.revision ?? 0) + 1 };
      for (const old of component.slice(1)) afterRevisionById[old._id!.toHexString()] = (old.revision ?? 0) + 1;
      await db.collection<IdentityChange>(CHANGES).insertOne({
        idempotencyKey: input.idempotencyKey,
        type: 'email-overlap-merge',
        canonicalId: canonical._id!,
        sourceIds: component.slice(1).map(doc => doc._id!),
        before: component.map(doc => ({ ...doc })),
        beforeEvents,
        afterEvents,
        beforePlans,
        afterPlans,
        afterRevisionById,
        actorId: input.actorId,
        reason: input.reason,
        createdAt: new Date(),
        requestFingerprint,
        historyDigest: await historyReferenceDigest(db, component.map(doc => doc._id!), session),
      }, { session });
      resultId = canonical._id!;
    };
    if (input.session) await execute();
    else await session.withTransaction(execute);
    if (!resultId) throw new Error('Reconciliation completed without a canonical ID');
    return resultId;
  } finally {
    if (!input.session) await session.endSession();
  }
}

export async function compensateAttendeeMerge(idempotencyKey: string, actorId: string, reason: string, compensationKey: string): Promise<void> {
  if (![idempotencyKey, actorId, reason, compensationKey].every(value => value.trim())) {
    throw new IdentityReconciliationError('INVALID', 'Operation, actor, reason, and compensation key are required');
  }
  const db = await getDb();
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      const changes = db.collection<IdentityChange>(CHANGES);
      const original = await changes.findOne({ idempotencyKey }, { session });
      if (!original || original.type !== 'email-overlap-merge') throw new IdentityReconciliationError('NOT_FOUND', 'Merge audit operation not found');
      const priorCompensation = await changes.findOne({ idempotencyKey: compensationKey }, { session });
      if (original.compensatedBy) {
        if (original.compensatedBy === compensationKey || (priorCompensation?.type === 'compensating-split' && priorCompensation.requestFingerprint === JSON.stringify({ compensationOf: idempotencyKey, compensationKey, actorId, reason }))) return;
        throw new IdentityReconciliationError('ALREADY_APPLIED', 'Merge already has a compensation');
      }
      if (priorCompensation?.type === 'compensating-split' && priorCompensation.requestFingerprint === JSON.stringify({ compensationOf: idempotencyKey, compensationKey, actorId, reason })) {
        return;
      }
      if (priorCompensation) throw new IdentityReconciliationError('ALREADY_APPLIED', 'Compensation idempotency key was used for another operation');
      for (const before of original.before) {
        const id = before._id!.toHexString();
        const current = await db.collection<IAttendee>(ATTENDEES).findOne({ _id: before._id }, { session });
        if (!current || (current.revision ?? 0) !== original.afterRevisionById[id]) {
          throw new IdentityReconciliationError('CONFLICT', `Attendee ${id} changed after merge; reviewed split is required`);
        }
      }
      const currentHistoryDigest = await historyReferenceDigest(db, original.before.map(doc => doc._id!), session);
      if (original.historyDigest === undefined) {
        // Old audits have no source snapshot; refuse compensation if histories now exist.
        const emptyDigest = await historyReferenceDigest(db, [], session);
        if (currentHistoryDigest !== emptyDigest) throw new IdentityReconciliationError('CONFLICT', 'Source histories were added after merge; reviewed split is required');
      } else if (currentHistoryDigest !== original.historyDigest) {
        throw new IdentityReconciliationError('CONFLICT', 'Source histories changed after merge; reviewed split is required');
      }
      const afterEventSnapshots = new Map(original.afterEvents.map(item => [item._id.toHexString(), item.snapshot]));
      for (const before of original.beforeEvents) {
        const current = await db.collection<IEvent>(EVENTS).findOne({ _id: before._id }, { session });
        if (!current || !isDeepStrictEqual(eventIdentitySnapshot(current), afterEventSnapshots.get(before._id.toHexString()))) {
          throw new IdentityReconciliationError('CONFLICT', `Event ${before._id} changed after merge; use a reviewed split instead of automatic compensation`);
        }
      }
      const afterPlanSnapshots = new Map(original.afterPlans.map(item => [item._id.toHexString(), item.planAttendees]));
      for (const before of original.beforePlans) {
        const current = await db.collection<IEnablementPlan>(PLANS).findOne({ _id: before._id }, { session });
        if (!current || !isDeepStrictEqual(current.planAttendees, afterPlanSnapshots.get(before._id.toHexString()))) {
          throw new IdentityReconciliationError('CONFLICT', `Plan ${before._id} changed after merge; use a reviewed split instead of automatic compensation`);
        }
      }
      // Temporarily release the canonical alias set, then restore original owners without a unique-index collision.
      const released = await db.collection<IAttendee>(ATTENDEES).updateOne(
        { _id: original.canonicalId, revision: original.afterRevisionById[original.canonicalId.toHexString()] },
        { $set: { emails: [] } },
        { session },
      );
      if (released.modifiedCount !== 1) throw new IdentityReconciliationError('STALE', 'Could not release canonical aliases for compensation');
      for (const before of original.before.slice(1)) {
        const restored = await db.collection<IAttendee>(ATTENDEES).updateOne(
          { _id: before._id, status: 'merged', mergedInto: original.canonicalId, revision: original.afterRevisionById[before._id!.toHexString()] },
          { $set: { ...before, revision: original.afterRevisionById[before._id!.toHexString()] + 1, updatedAt: new Date() }, $unset: { mergedInto: '', status: '' } },
          { session },
        );
        if (restored.modifiedCount !== 1) throw new IdentityReconciliationError('STALE', `Could not restore attendee ${before._id}`);
      }
      const canonicalBefore = original.before.find(doc => doc._id!.equals(original.canonicalId))!;
      const canonicalCurrent = await db.collection<IAttendee>(ATTENDEES).updateOne(
        { _id: original.canonicalId, revision: original.afterRevisionById[original.canonicalId.toHexString()] },
        { $set: { ...canonicalBefore, revision: original.afterRevisionById[original.canonicalId.toHexString()] + 1, updatedAt: new Date() }, $unset: { mergedInto: '', status: '' } },
        { session },
      );
      if (canonicalCurrent.modifiedCount !== 1) throw new IdentityReconciliationError('STALE', 'Canonical profile changed during compensation');
      for (const before of original.beforeEvents) {
        const { _id, ...snapshot } = before;
        const unset = Object.fromEntries(EVENT_IDENTITY_FIELDS.filter(field => !Object.prototype.hasOwnProperty.call(snapshot, field)).map(field => [field, '']));
        const eventCollection = db.collection<IEvent>(EVENTS);
        const result = Object.keys(unset).length
          ? await eventCollection.updateOne({ _id }, { $set: snapshot, $unset: unset as Record<string, ''> }, { session })
          : await eventCollection.updateOne({ _id }, { $set: snapshot }, { session });
        if (result.modifiedCount !== 1) throw new IdentityReconciliationError('STALE', `Could not restore event ${_id}`);
      }
      for (const before of original.beforePlans) {
        const { _id, ...snapshot } = before;
        const planCollection = db.collection<IEnablementPlan>(PLANS);
        const result = snapshot.planAttendees === undefined
          ? await planCollection.updateOne({ _id }, { $unset: { planAttendees: '' } }, { session })
          : await planCollection.updateOne({ _id }, { $set: { planAttendees: snapshot.planAttendees } }, { session });
        if (result.modifiedCount !== 1) throw new IdentityReconciliationError('STALE', `Could not restore plan ${_id}`);
      }
      await changes.updateOne({ _id: original._id, compensatedBy: { $exists: false } }, { $set: { compensatedBy: compensationKey } }, { session });
      await changes.insertOne({
        idempotencyKey: compensationKey,
        type: 'compensating-split',
        canonicalId: original.canonicalId,
        sourceIds: original.sourceIds,
        before: original.before,
        beforeEvents: original.afterEvents,
        afterEvents: original.beforeEvents,
        beforePlans: original.afterPlans,
        afterPlans: original.beforePlans,
        afterRevisionById: Object.fromEntries(original.before.map(doc => [doc._id!.toHexString(), original.afterRevisionById[doc._id!.toHexString()] + 1])), 
        actorId,
        reason,
        createdAt: new Date(),
        requestFingerprint: JSON.stringify({ compensationOf: idempotencyKey, compensationKey, actorId, reason }),
      }, { session });
    });
  } finally {
    await session.endSession();
  }
}
