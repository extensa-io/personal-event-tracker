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

  // Try to find existing attendee by any of their emails
  const existing = await db.collection<IAttendee>(COLLECTION).findOne({
    emails: email,
  });

  if (existing) {
    // Update name/company/jobTitle if they look more complete
    const updates: Record<string, unknown> = {};
    if (input.name && input.name.length > (existing.name?.length || 0)) {
      updates.name = input.name;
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
    name: input.name,
    emails: [email],
    company: input.company,
    jobTitle: input.jobTitle,
  });

  return result.insertedId;
}

export async function getEventAttendees(
  eventAttendees: IEventAttendee[]
): Promise<{ name: string; email: string; status: 'checked_in' | 'registered' }[]> {
  if (!eventAttendees?.length) return [];
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const statusMap = new Map(eventAttendees.map(a => [a.attendeeId.toString(), a.status]));
  const attendees = await db.collection<IAttendee>(COLLECTION).find({ _id: { $in: ids } }).toArray();
  return attendees
    .map(a => ({
      name: a.name,
      email: a.emails[0] || '',
      status: statusMap.get(a._id!.toString()) ?? 'registered',
    }))
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'checked_in' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

export async function upsertAttendees(
  inputs: UpsertAttendeeInput[]
): Promise<ObjectId[]> {
  const ids: ObjectId[] = [];
  for (const input of inputs) {
    if (!input.email?.trim()) continue;
    const id = await upsertAttendee(input);
    ids.push(id);
  }
  return ids;
}
