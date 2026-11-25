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
    emails: email,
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
      await db.collection<IAttendee>(COLLECTION).updateOne(
        { _id: existing._id },
        { $set: updates }
      );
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
    const winner = await db.collection<IAttendee>(COLLECTION).findOne({ emails: email });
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
 * and recalculating plans. `npm run merge-attendees` does that consolidation.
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
): Promise<{ name: string; email: string; engagement: IEventAttendee['engagement']; badges: string[] }[]> {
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
  const ids: ObjectId[] = [];
  for (const input of inputs) {
    if (!input.email?.trim()) continue;
    if (isMongoDBEmail(input.email)) continue;
    const id = await upsertAttendee(input);
    ids.push(id);
  }
  return ids;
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
  events: { _id?: ObjectId; eventAttendees?: IEventAttendee[]; badgedUsers?: { name: string; emails: string[]; badges: string[] }[]; badgeEarnerAssignments?: { emails: string[]; attendeeId: string | null }[] }[]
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
    const attendeeIdByEmail = new Map<string, string>();
    for (const row of event.eventAttendees) {
      const attendee = attendeesById.get(row.attendeeId.toString());
      for (const email of attendee?.emails ?? []) attendeeIdByEmail.set(email.toLowerCase(), row.attendeeId.toString());
    }
    const assigned = new Set((event.badgeEarnerAssignments ?? [])
      .map(item => item.emails.map(email => email.toLowerCase().trim()).sort().join('|')));
    const matchesPerAttendee = new Map<string, number>();
    for (const user of event.badgedUsers) {
      const identity = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
      if (assigned.has(identity)) continue;
      const matchedIds = new Set(user.emails
        .map(email => attendeeIdByEmail.get(email.toLowerCase()))
        .filter((id): id is string => !!id));
      for (const attendeeId of matchedIds) {
        const count = (matchesPerAttendee.get(attendeeId) ?? 0) + 1;
        matchesPerAttendee.set(attendeeId, count);
        if (count > 1) eventsNeedingReview.add(event._id.toString());
      }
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
  const earnersByAttendee = new Map<string, { attendee: IAttendee; earners: { name: string; emails: string[]; badges: string[] }[] }>();
  for (const user of badgedUsers) {
    const identityKey = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
    if (assignmentByIdentity.has(identityKey)) continue;
    const matched = [...new Set(user.emails.map(email => attendeeByEmail.get(email.toLowerCase())).filter((a): a is IAttendee => !!a))];
    for (const attendee of matched) {
      const attendeeId = attendee._id!.toString();
      const group = earnersByAttendee.get(attendeeId) ?? { attendee, earners: [] };
      group.earners.push(user);
      earnersByAttendee.set(attendeeId, group);
    }
  }
  return [...earnersByAttendee.values()]
    .filter(group => group.earners.length > 1)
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
