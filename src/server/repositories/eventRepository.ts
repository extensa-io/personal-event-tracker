import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';
import { assignSessionIds } from '@/lib/sessionIds';
import { canonicalizeEvents, canonicalAuthorityEnabled } from '@/lib/attendees/authority';

const COLLECTION = 'events';

export type CreateEventInput = Omit<IEvent, '_id'>;
export type UpdateEventInput = Partial<Omit<IEvent, '_id'>>;

export async function findAllEvents(): Promise<WithId<IEvent>[]> {
  const db = await getDb();
  return canonicalizeEvents(await db.collection<IEvent>(COLLECTION).find().sort({ date: -1 }).toArray());
}

export async function findRawEventById(id: string): Promise<WithId<IEvent> | null> {
  const db = await getDb();
  return db.collection<IEvent>(COLLECTION).findOne({ _id: new ObjectId(id) });
}

export async function findEventById(id: string): Promise<WithId<IEvent> | null> {
  const event = await findRawEventById(id);
  return event ? (await canonicalizeEvents([event]))[0] ?? null : null;
}

export async function createEvent(data: CreateEventInput): Promise<WithId<IEvent>> {
  const db = await getDb();
  const record = { ...data, sessions: assignSessionIds(data.sessions ?? []) as IEvent['sessions'] };
  const result = await db.collection<IEvent>(COLLECTION).insertOne(record as IEvent);
  return { ...record, _id: result.insertedId } as WithId<IEvent>;
}

export async function updateEvent(
  id: string,
  data: UpdateEventInput
): Promise<WithId<IEvent> | null> {
  const db = await getDb();
  // All event writes invalidate review previews and race-check badge sync.
  const { attendeeIdentityRevision: _ignoredRevision, ...patch } = data;
  void _ignoredRevision;
  if (patch.sessions) patch.sessions = assignSessionIds(patch.sessions) as IEvent['sessions'];
  const result = await db.collection<IEvent>(COLLECTION).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: patch, $inc: { attendeeIdentityRevision: 1 } },
    { returnDocument: 'after' }
  );
  return result;
}

export async function deleteEvent(id: string): Promise<boolean> {
  const db = await getDb();
  if (canonicalAuthorityEnabled()) {
    const session = db.client.startSession();
    try {
      return await session.withTransaction(async () => {
        const _id = new ObjectId(id);
        const checkpoint = await db.collection('attendeeProjectionStates').findOne({ _id }, { session });
        const plan = await db.collection('enablementPlans').findOne({ eventIds: _id }, { session });
        if (checkpoint || plan) throw new Error('Event has retained history or plan references; reviewed archival workflow required');
        return (await db.collection<IEvent>(COLLECTION).deleteOne({ _id }, { session })).deletedCount === 1;
      });
    } finally { await session.endSession(); }
  }
  const result = await db.collection<IEvent>(COLLECTION).deleteOne({ _id: new ObjectId(id) });
  return result.deletedCount === 1;
}
