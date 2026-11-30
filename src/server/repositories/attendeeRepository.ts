import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IAttendee } from '@/server/models/attendee';
import { IBadgeDuplicateReviewGroup, IEventAttendee } from '@/server/models/event';

const COLLECTION = 'attendees';

export interface UpsertAttendeeInput {
  name: string;
  email: string;
  company: string;
  jobTitle: string;
}

export async function upsertAttendee(input: UpsertAttendeeInput): Promise<ObjectId> {
  const db = await getDb();
  const email = input.email.toLowerCase().trim();
  const normalizedName = input.name ? toTitleCase(input.name) : input.name;

  // Try to find existing attendee by any of their emails
  const existing = await db.collection<IAttendee>(COLLECTION).findOne({
    emails: email, status: { $ne: 'merged' },
  });

  if (existing) {
    // Update name/company/jobTitle if they look more complete
    const updates: Record<string, unknown> = {};
    if (normalizedName && normalizedName.length > (existing.name?.length || 0)) {
      updates.name = normalizedName;
    } else if (existing.name && existing.name !== toTitleCase(existing.name)) {
      updates.name = toTitleCase(existing.name);
    }
    if (input.company && (!existing.company || existing.company.length < input.company.length)) {
      updates.company = input.company;
    }
    if (input.jobTitle && (!existing.jobTitle || existing.jobTitle.length < input.jobTitle.length)) {
      updates.jobTitle = input.jobTitle;
    }

    if (Object.keys(updates).length > 0) {
      const changed = await db.collection<IAttendee>(COLLECTION).updateOne(
        { _id: existing._id, status: { $ne: 'merged' }, revision: existing.revision ?? { $exists: false } },
        { $set: updates, $inc: { revision: 1 } }
      );
      if (changed.matchedCount !== 1) throw new Error('Attendee changed during import; retry with current identity');
    }

    return existing._id!;
  }

  // Create new attendee. `attendees.emails` is a unique multikey index, so a
  // concurrent insert of the same address loses the race with E11000 rather
  // than silently creating a second record for one person — re-read and use the
  // winner's document.
  try {
    const result = await db.collection<IAttendee>(COLLECTION).insertOne({
      name: normalizedName,
      emails: [email],
      company: input.company,
      jobTitle: input.jobTitle,
    });
    return result.insertedId;
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    const winner = await db.collection<IAttendee>(COLLECTION).findOne({ emails: email, status: { $ne: 'merged' } });
    if (!winner) throw err;
    return winner._id!;
  }
}

/** MongoDB duplicate-key violation. */
export function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

export interface AttachEmailsResult {
  /** Emails actually added to the target attendee. */
  added: string[];
  /** Emails skipped because another attendee document already owns them. */
  conflicts: { email: string; ownedBy: ObjectId }[];
}

/**
 * Adds emails to an attendee without violating the unique index on
 * `attendees.emails`.
 *
 * An address already held by a DIFFERENT attendee is skipped rather than moved.
 * A conflict means the badge earner is already represented by another attendee
 * record, so the badge is not lost — the two records are simply not consolidated
 * here, because merging attendees also requires repointing every event reference
 * and recalculating plans. Global consolidation requires a reviewed,
 * conflict-aware identity merge; do not move ownership automatically.
 *
 * Callers get the conflicts back so they can surface or log them; this never
 * throws on contention.
 */
export async function attachEmailsToAttendee(
  attendeeId: ObjectId | string,
  emails: string[],
): Promise<AttachEmailsResult> {
  const db = await getDb();
  const _id = typeof attendeeId === 'string' ? new ObjectId(attendeeId) : attendeeId;

  const normalized = [...new Set(emails.map(e => e.toLowerCase().trim()).filter(Boolean))];
  if (normalized.length === 0) return { added: [], conflicts: [] };

  // Anyone else already holding one of these addresses.
  const owners = await db.collection<IAttendee>(COLLECTION)
    .find({ emails: { $in: normalized }, _id: { $ne: _id } })
    .project<{ _id: ObjectId; emails: string[] }>({ emails: 1 })
    .toArray();

  const takenBy = new Map<string, ObjectId>();
  for (const owner of owners) {
    for (const email of owner.emails ?? []) {
      if (normalized.includes(email)) takenBy.set(email, owner._id);
    }
  }

  const added = normalized.filter(e => !takenBy.has(e));
  const conflicts = [...takenBy].map(([email, ownedBy]) => ({ email, ownedBy }));

  if (added.length > 0) {
    try {
      await db.collection<IAttendee>(COLLECTION).updateOne(
        { _id },
        { $addToSet: { emails: { $each: added } } }
      );
    } catch (err) {
      // Lost a race against a concurrent writer claiming the same address.
      if (!isDuplicateKeyError(err)) throw err;
      return { added: [], conflicts: [...conflicts, ...added.map(email => ({ email, ownedBy: _id }))] };
    }
  }

  return { added, conflicts };
}

export async function getEventAttendees(
  eventAttendees: IEventAttendee[],
  badgedUsers?: { emails: string[]; badges: string[] }[],
  assignments: { emails: string[]; attendeeId: string | null }[] = []
): Promise<{ attendeeId: string; name: string; email: string; engagement: IEventAttendee['engagement']; badges: string[] }[]> {
  if (!eventAttendees?.length) return [];
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const engagementMap = new Map(eventAttendees.map(a => [a.attendeeId.toString(), a.engagement]));
  const attendees = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  const attendeeIdByEmail = new Map<string, string>();
  const attendeeById = new Map(attendees.map(attendee => [attendee._id!.toString(), attendee]));
  for (const attendee of attendees) {
    for (const email of attendee.emails) attendeeIdByEmail.set(email.toLowerCase(), attendee._id!.toString());
  }
  const assignmentByIdentity = new Map(assignments.map(a => [a.emails.map(e => e.toLowerCase().trim()).sort().join('|'), a.attendeeId]));
  const badgeNamesByAttendeeId = new Map<string, Set<string>>();
  for (const user of badgedUsers ?? []) {
    const key = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
    let targetIds: string[];
    if (assignmentByIdentity.has(key)) {
      const target = assignmentByIdentity.get(key);
      targetIds = target && attendeeById.has(target) ? [target] : [];
    } else {
      targetIds = [...new Set(user.emails.map(email => attendeeIdByEmail.get(email.toLowerCase())).filter((id): id is string => !!id))];
    }
    for (const target of targetIds) {
      const badges = badgeNamesByAttendeeId.get(target) ?? new Set<string>();
      for (const badge of user.badges) badges.add(badge);
      badgeNamesByAttendeeId.set(target, badges);
    }
  }
  return attendees
    .map(a => ({
      attendeeId: a._id!.toHexString(),
      name: a.name,
      email: a.emails[0] || '',
      engagement: engagementMap.get(a._id!.toString()) ?? 'low',
      badges: [...(badgeNamesByAttendeeId.get(a._id!.toString()) ?? [])],
    }))
    .sort((a, b) => {
      const byBadges = b.badges.length - a.badges.length;
      return byBadges !== 0 ? byBadges : a.name.localeCompare(b.name);
    });
}

// Recalculate engagement for in-person event attendees based on badge ownership.
// Premium if they earned ≥1 badge, meaningful otherwise.
export async function recalculateEngagementFromBadges(
  eventAttendees: IEventAttendee[],
  badgedUsers: { emails: string[] }[],
  assignments: { emails: string[]; attendeeId: string | null }[] = []
): Promise<IEventAttendee[]> {
  if (!eventAttendees?.length) return [];
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const attendeeDocs = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  const attendeeIdByEmail = new Map<string, string>();
  for (const attendee of attendeeDocs) {
    for (const email of attendee.emails) attendeeIdByEmail.set(email.toLowerCase(), attendee._id!.toString());
  }
  const eventIds = new Set(eventAttendees.map(row => row.attendeeId.toString()));
  const assignmentByIdentity = new Map(assignments.map(a => [a.emails.map(e => e.toLowerCase().trim()).sort().join('|'), a.attendeeId]));
  const badgedAttendeeIds = new Set<string>();
  for (const user of badgedUsers) {
    const key = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
    const assignedId = assignmentByIdentity.get(key);
    if (assignmentByIdentity.has(key)) {
      if (assignedId && eventIds.has(assignedId)) badgedAttendeeIds.add(assignedId);
      continue;
    }
    for (const email of user.emails) {
      const attendeeId = attendeeIdByEmail.get(email.toLowerCase());
      if (attendeeId) badgedAttendeeIds.add(attendeeId);
    }
  }
  return eventAttendees.map(ea => ({
    ...ea,
    engagement: badgedAttendeeIds.has(ea.attendeeId.toString()) ? 'premium' : 'meaningful',
  }));
}

export function isMongoDBEmail(email: string): boolean {
  return /@mongodb\.com$/i.test(email.trim());
}

export function toTitleCase(name: string): string {
  return name.trim().replace(/\S+/g, word => word[0].toUpperCase() + word.slice(1).toLowerCase());
}

export async function upsertAttendees(
  inputs: UpsertAttendeeInput[]
): Promise<ObjectId[]> {
  const eligible = inputs.filter(input => input.email?.trim() && !isMongoDBEmail(input.email));
  const ids: ObjectId[] = new Array(eligible.length);
  // Process different addresses concurrently, but keep repeated rows for the
  // same address sequential so richer profile updates are not overwritten.
  // Bound concurrency rather than opening thousands of DB operations at once.
  const groups = new Map<string, { input: UpsertAttendeeInput; index: number }[]>();
  eligible.forEach((input, index) => {
    const email = input.email.toLowerCase().trim();
    const group = groups.get(email) ?? [];
    group.push({ input, index });
    groups.set(email, group);
  });
  const queue = [...groups.values()];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(20, queue.length) }, async () => {
    while (next < queue.length) {
      const group = queue[next++];
      for (const { input, index } of group) {
        ids[index] = await upsertAttendee(input);
      }
    }
  }));
  return ids;
}

export async function recalculateBadgeAttribution(
  eventAttendees: IEventAttendee[],
  badgedUsers: { emails: string[]; badges: string[] }[],
  assignments: { emails: string[]; attendeeId: string | null }[] = [],
  preserveNonBadgeEngagement = false
): Promise<{ eventAttendees: IEventAttendee[]; badgedAttendees: number; badgesByAttendees: number }> {
  if (!eventAttendees?.length) {
    return { eventAttendees: [], badgedAttendees: 0, badgesByAttendees: 0 };
  }
  // An attendee can be referenced more than once by legacy writes or review
  // actions. Use one row per person for both metrics and the persisted roster,
  // retaining the strongest engagement tier when duplicate rows disagree.
  const engagementOrder = { premium: 0, meaningful: 1, low: 2, registered: 3 };
  const uniqueRows = new Map<string, IEventAttendee>();
  for (const row of eventAttendees) {
    const key = row.attendeeId.toString();
    const existing = uniqueRows.get(key);
    if (!existing || engagementOrder[row.engagement] < engagementOrder[existing.engagement]) {
      uniqueRows.set(key, row);
    }
  }
  eventAttendees = [...uniqueRows.values()];
  if (!badgedUsers?.length) {
    return {
      eventAttendees: preserveNonBadgeEngagement
        ? eventAttendees
        : eventAttendees.map(row => ({ ...row, engagement: 'meaningful' })),
      badgedAttendees: 0,
      badgesByAttendees: 0,
    };
  }
  const db = await getDb();
  const rowsById = new Map(eventAttendees.map(row => [row.attendeeId.toString(), row]));
  const docs = await db.collection<IAttendee>(COLLECTION)
    .find({ _id: { $in: eventAttendees.map(row => new ObjectId(row.attendeeId)) } })
    .toArray();
  const attendeeIdByEmail = new Map<string, string>();
  for (const attendee of docs) {
    for (const email of attendee.emails ?? []) attendeeIdByEmail.set(email.toLowerCase(), attendee._id!.toString());
  }
  const assignmentByIdentity = new Map(assignments.map(assignment => [
    assignment.emails.map(email => email.toLowerCase().trim()).sort().join('|'),
    assignment.attendeeId,
  ]));
  const badgeNamesByAttendee = new Map<string, Set<string>>();

  for (const user of badgedUsers) {
    const identity = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
    let attendeeIds: string[];
    if (assignmentByIdentity.has(identity)) {
      const assignedId = assignmentByIdentity.get(identity);
      attendeeIds = assignedId && rowsById.has(assignedId) ? [assignedId] : [];
    } else {
      attendeeIds = [...new Set(user.emails
        .map(email => attendeeIdByEmail.get(email.toLowerCase()))
        .filter((attendeeId): attendeeId is string => !!attendeeId))];
    }
    for (const attendeeId of attendeeIds) {
      const badgeNames = badgeNamesByAttendee.get(attendeeId) ?? new Set<string>();
      for (const badge of user.badges) badgeNames.add(badge);
      badgeNamesByAttendee.set(attendeeId, badgeNames);
    }
  }

  const updated = eventAttendees.map(row => {
    const earned = (badgeNamesByAttendee.get(row.attendeeId.toString())?.size ?? 0) > 0;
    if (!earned && preserveNonBadgeEngagement) return row;
    return { ...row, engagement: earned ? 'premium' as const : 'meaningful' as const };
  });
  return {
    eventAttendees: updated,
    badgedAttendees: badgeNamesByAttendee.size,
    badgesByAttendees: countBadgesForEventAttendees(eventAttendees, badgeNamesByAttendee),
  };
}

export function countBadgesForEventAttendees(
  eventAttendees: IEventAttendee[],
  badgesByAttendeeId: Map<string, Set<string>>
): number {
  if (!eventAttendees?.length || badgesByAttendeeId.size === 0) return 0;
  const attendeeIds = new Set(eventAttendees.map(row => row.attendeeId.toString()));
  return [...attendeeIds].reduce((sum, id) => sum + (badgesByAttendeeId.get(id)?.size ?? 0), 0);
}

export async function countBadgesFromAttendees(
  eventAttendees: IEventAttendee[],
  badgedUsers: { emails: string[]; badges: string[] }[],
  assignments: { emails: string[]; attendeeId: string | null }[] = []
): Promise<number> {
  if (!eventAttendees?.length || !badgedUsers?.length) return 0;
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const docs = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  const eventAttendeeIds = new Set(eventAttendees.map(row => row.attendeeId.toString()));
  const attendeeIdByEmail = new Map<string, string>();
  for (const attendee of docs) {
    const attendeeId = attendee._id!.toString();
    if (!eventAttendeeIds.has(attendeeId)) continue;
    for (const email of attendee.emails) attendeeIdByEmail.set(email.toLowerCase(), attendeeId);
  }
  const assignmentByIdentity = new Map(
    assignments.map(assignment => [
      assignment.emails.map(email => email.toLowerCase().trim()).sort().join('|'),
      assignment.attendeeId,
    ])
  );
  const badgeNamesByAttendeeId = new Map<string, Set<string>>();
  for (const user of badgedUsers) {
    const identityKey = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
    const hasAssignment = assignmentByIdentity.has(identityKey);
    const assignedAttendeeId = assignmentByIdentity.get(identityKey);
    const matchingAttendeeIds = hasAssignment
      ? (assignedAttendeeId && eventAttendeeIds.has(assignedAttendeeId) ? [assignedAttendeeId] : [])
      : [...new Set(user.emails
        .map(email => attendeeIdByEmail.get(email.toLowerCase()))
        .filter((attendeeId): attendeeId is string => !!attendeeId))];

    for (const attendeeId of matchingAttendeeIds) {
      const badges = badgeNamesByAttendeeId.get(attendeeId) ?? new Set<string>();
      for (const badge of user.badges) badges.add(badge);
      badgeNamesByAttendeeId.set(attendeeId, badges);
    }
  }

  // Count distinct badge types per attendee. Email collisions are deduped until
  // a reviewer explicitly assigns each earner identity to a roster attendee.
  return [...badgeNamesByAttendeeId.values()].reduce((sum, badges) => sum + badges.size, 0);
}

// Unique attendees who earned ≥1 badge. Uses email intersection — independent
// of engagement tier so virtual-Zoom-premium attendees who never earned a badge
// don't get counted.
export async function getEventAttendeeOptions(
  eventAttendees: IEventAttendee[]
): Promise<{ attendeeId: string; name: string; email: string }[]> {
  if (!eventAttendees?.length) return [];
  const db = await getDb();
  const ids = eventAttendees.map(row => new ObjectId(row.attendeeId));
  const docs = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  return docs.map(attendee => ({ attendeeId: attendee._id!.toString(), name: attendee.name, email: attendee.emails[0] ?? '' }));
}

export async function findEventsWithBadgeDuplicateReview(
  events: { _id?: ObjectId; eventAttendees?: IEventAttendee[]; badgedUsers?: { name: string; emails: string[]; badges: string[] }[]; badgeEarnerAssignments?: { emails: string[]; attendeeId: string | null }[]; attendeeListSource?: string; attendeeListImported?: boolean; zoomStats?: unknown; possibleMatches?: unknown[]; unlinkedEarners?: unknown[] }[]
): Promise<Set<string>> {
  const rosterIds = [...new Set(events.flatMap(event => (event.eventAttendees ?? []).map(row => row.attendeeId.toString())))];
  if (!rosterIds.length) return new Set();
  const db = await getDb();
  const docs = await db.collection<IAttendee>(COLLECTION)
    .find({ _id: { $in: rosterIds.map(id => new ObjectId(id)) } })
    .toArray();
  const attendeesById = new Map(docs.map(attendee => [attendee._id!.toString(), attendee]));
  const eventsNeedingReview = new Set<string>();

  for (const event of events) {
    if (!event._id || !event.badgedUsers?.length || !event.eventAttendees?.length) continue;
    if ((event.possibleMatches?.length ?? 0) > 0 || (event.unlinkedEarners?.length ?? 0) > 0) {
      eventsNeedingReview.add(event._id.toString());
    }
    const attendeeIdByEmail = new Map<string, string>();
    for (const row of event.eventAttendees) {
      const attendee = attendeesById.get(row.attendeeId.toString());
      for (const email of attendee?.emails ?? []) attendeeIdByEmail.set(email.toLowerCase(), row.attendeeId.toString());
    }
    const assigned = new Set((event.badgeEarnerAssignments ?? [])
      .map(item => item.emails.map(email => email.toLowerCase().trim()).sort().join('|')));
    const earnersPerAttendee = new Map<string, boolean[]>();
    for (const user of event.badgedUsers) {
      const identity = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
      const matchedIds = new Set(user.emails
        .map(email => attendeeIdByEmail.get(email.toLowerCase()))
        .filter((id): id is string => !!id));
      for (const attendeeId of matchedIds) {
        const earners = earnersPerAttendee.get(attendeeId) ?? [];
        earners.push(!assigned.has(identity));
        earnersPerAttendee.set(attendeeId, earners);
      }
    }
    if ([...earnersPerAttendee.values()].some(earners => earners.length > 1 && earners.some(unresolved => unresolved))) {
      eventsNeedingReview.add(event._id.toString());
    }
  }
  return eventsNeedingReview;
}

export async function getBadgeDuplicateReviewGroups(
  eventAttendees: IEventAttendee[],
  badgedUsers: { name: string; emails: string[]; badges: string[] }[],
  assignments: { emails: string[]; attendeeId: string | null }[] = []
): Promise<IBadgeDuplicateReviewGroup[]> {
  if (!eventAttendees?.length || !badgedUsers?.length) return [];
  const db = await getDb();
  const ids = eventAttendees.map(row => new ObjectId(row.attendeeId));
  const docs = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  const attendeeByEmail = new Map<string, IAttendee>();
  for (const attendee of docs) {
    for (const email of attendee.emails) attendeeByEmail.set(email.toLowerCase(), attendee);
  }
  const assignmentByIdentity = new Map(assignments.map(a => [a.emails.map(e => e.toLowerCase().trim()).sort().join('|'), a.attendeeId]));
  const earnersByAttendee = new Map<string, { attendee: IAttendee; earners: ({ name: string; emails: string[]; badges: string[]; assignedAttendeeId?: string | null; hasAssignment: boolean })[] }>();
  for (const user of badgedUsers) {
    const identityKey = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
    const hasAssignment = assignmentByIdentity.has(identityKey);
    const assignedAttendeeId = assignmentByIdentity.get(identityKey);
    const matched = [...new Set(user.emails.map(email => attendeeByEmail.get(email.toLowerCase())).filter((a): a is IAttendee => !!a))];
    for (const attendee of matched) {
      const attendeeId = attendee._id!.toString();
      const group = earnersByAttendee.get(attendeeId) ?? { attendee, earners: [] };
      group.earners.push({ ...user, assignedAttendeeId, hasAssignment });
      earnersByAttendee.set(attendeeId, group);
    }
  }
  return [...earnersByAttendee.values()]
    .filter(group => group.earners.length > 1 && group.earners.some(earner => !earner.hasAssignment))
    .map(({ attendee, earners }) => ({
      attendeeId: attendee._id!.toString(),
      attendeeName: attendee.name,
      earners,
    }));
}

export async function countAttendeesWithBadges(
  eventAttendees: IEventAttendee[],
  badgedUsers: { emails: string[] }[],
  assignments: { emails: string[]; attendeeId: string | null }[] = []
): Promise<number> {
  if (!eventAttendees?.length || !badgedUsers?.length) return 0;
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const docs = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  const eventIds = new Set(eventAttendees.map(row => row.attendeeId.toString()));
  const attendeeIdByEmail = new Map<string, string>();
  for (const attendee of docs) {
    for (const email of attendee.emails) attendeeIdByEmail.set(email.toLowerCase(), attendee._id!.toString());
  }
  const assignmentByIdentity = new Map(assignments.map(a => [a.emails.map(e => e.toLowerCase().trim()).sort().join('|'), a.attendeeId]));
  const matchedAttendees = new Set<string>();
  for (const user of badgedUsers) {
    const key = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
    const assignedId = assignmentByIdentity.get(key);
    if (assignmentByIdentity.has(key)) {
      if (assignedId && eventIds.has(assignedId)) matchedAttendees.add(assignedId);
      continue;
    }
    for (const email of user.emails) {
      const attendeeId = attendeeIdByEmail.get(email.toLowerCase());
      if (attendeeId) matchedAttendees.add(attendeeId);
    }
  }
  return matchedAttendees.size;
}
