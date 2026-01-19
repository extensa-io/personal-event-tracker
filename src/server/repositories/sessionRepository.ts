import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';
import { ISession } from '@/server/models/session';

const COLLECTION = 'events';

export type CreateSessionInput = Omit<ISession, '_id'>;
export type UpdateSessionInput = Partial<Omit<ISession, '_id'>>;

export async function findSessionsByEventId(eventId: string): Promise<ISession[]> {
  const db = await getDb();
  const event = await db.collection<IEvent>(COLLECTION).findOne({
    _id: new ObjectId(eventId),
  });
  return event?.sessions || [];
}

export async function findSessionById(
  eventId: string,
  sessionId: string
): Promise<ISession | null> {
  const db = await getDb();
  const event = await db.collection<IEvent>(COLLECTION).findOne(
    { _id: new ObjectId(eventId) },
    { projection: { sessions: { $elemMatch: { _id: new ObjectId(sessionId) } } } }
  );
  return event?.sessions?.[0] || null;
}

export async function createSession(
  eventId: string,
  data: CreateSessionInput
): Promise<ISession> {
  const db = await getDb();
  const session: ISession = { ...data, _id: new ObjectId() };

  await db.collection<IEvent>(COLLECTION).updateOne(
    { _id: new ObjectId(eventId) },
    { $push: { sessions: session } }
  );

  return session;
}

export async function updateSession(
  eventId: string,
  sessionId: string,
  data: UpdateSessionInput
): Promise<ISession | null> {
  const db = await getDb();

  const updateFields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    updateFields[`sessions.$.${key}`] = value;
  }

  const result = await db.collection<IEvent>(COLLECTION).findOneAndUpdate(
    {
      _id: new ObjectId(eventId),
      'sessions._id': new ObjectId(sessionId),
    },
    { $set: updateFields },
    { returnDocument: 'after' }
  );

  return result?.sessions?.find((s) => s._id?.toString() === sessionId) || null;
}

export async function deleteSession(
  eventId: string,
  sessionId: string
): Promise<boolean> {
  const db = await getDb();
  const result = await db.collection<IEvent>(COLLECTION).updateOne(
    { _id: new ObjectId(eventId) },
    { $pull: { sessions: { _id: new ObjectId(sessionId) } } }
  );
  return result.modifiedCount === 1;
}
