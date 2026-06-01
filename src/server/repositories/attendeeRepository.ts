import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IAttendee } from '@/server/models/attendee';
import { IEventAttendee } from '@/server/models/event';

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

  // Create new attendee
  const result = await db.collection<IAttendee>(COLLECTION).insertOne({
    name: normalizedName,
    emails: [email],
    company: input.company,
    jobTitle: input.jobTitle,
  });

  return result.insertedId;
}

const ENGAGEMENT_ORDER = { premium: 0, meaningful: 1, low: 2, registered: 3 };

export async function getEventAttendees(
  eventAttendees: IEventAttendee[],
  badgedUsers?: { emails: string[]; badges: string[] }[]
): Promise<{ name: string; email: string; engagement: IEventAttendee['engagement']; badges: string[] }[]> {
  if (!eventAttendees?.length) return [];
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const engagementMap = new Map(eventAttendees.map(a => [a.attendeeId.toString(), a.engagement]));
  // Build a flat email → badges map from the multi-email BadgedUser entries
  const badgesByEmail = new Map<string, string[]>();
  for (const u of (badgedUsers || [])) {
    for (const email of u.emails) {
      badgesByEmail.set(email.toLowerCase(), u.badges);
    }
  }
  const attendees = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  return attendees
    .map(a => ({
      name: a.name,
      email: a.emails[0] || '',
      engagement: engagementMap.get(a._id!.toString()) ?? 'low',
      badges: a.emails.reduce<string[]>((found, e) => found.length ? found : (badgesByEmail.get(e.toLowerCase()) || []), []),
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
  badgedUsers: { emails: string[] }[]
): Promise<IEventAttendee[]> {
  if (!eventAttendees?.length) return [];
  const db = await getDb();
  const badgedEmails = new Set(badgedUsers.flatMap(u => u.emails.map(e => e.toLowerCase())));
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const attendeeDocs = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  const emailsById = new Map(attendeeDocs.map(a => [a._id!.toString(), a.emails.map(e => e.toLowerCase())]));
  return eventAttendees.map(ea => ({
    ...ea,
    engagement: (emailsById.get(ea.attendeeId.toString()) || []).some(e => badgedEmails.has(e)) ? 'premium' : 'meaningful',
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
  badgedUsers: { emails: string[]; badges: string[] }[]
): Promise<number> {
  if (!eventAttendees?.length || !badgedUsers?.length) return 0;
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const docs = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  const attendeeEmails = new Set(docs.flatMap(a => a.emails.map(e => e.toLowerCase())));
  return badgedUsers
    .filter(u => u.emails.some(e => attendeeEmails.has(e.toLowerCase())))
    .reduce((sum, u) => sum + u.badges.length, 0);
}

// Unique attendees who earned ≥1 badge. Uses email intersection — independent
// of engagement tier so virtual-Zoom-premium attendees who never earned a badge
// don't get counted.
export async function countAttendeesWithBadges(
  eventAttendees: IEventAttendee[],
  badgedUsers: { emails: string[] }[]
): Promise<number> {
  if (!eventAttendees?.length || !badgedUsers?.length) return 0;
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const docs = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  const badgedEmails = new Set(badgedUsers.flatMap(u => u.emails.map(e => e.toLowerCase())));
  return docs.filter(a => a.emails.some(e => badgedEmails.has(e.toLowerCase()))).length;
}
