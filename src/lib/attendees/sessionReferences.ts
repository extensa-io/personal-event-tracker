import { ObjectId, type Db } from 'mongodb';
import type { IEvent } from '@/server/models/event';
import { digest, eventHistoryDigest } from './projections';

export interface SessionReferencePlan {
  eventId: string;
  originalDigest: string;
  mappedDigest: string;
  entries: { index: number; sessionDigest: string; sessionId: string; assigned: boolean }[];
}

/** Position is used only against the exact reviewed snapshot, never to match an edited session.
 * Event ID + original snapshot + index distinguish otherwise identical session occurrences.
 */
export function planSessionReferences(event: IEvent): SessionReferencePlan {
  const originalDigest = eventHistoryDigest(event);
  const entries = (event.sessions ?? []).map((session, index) => {
    if (session._id && !(session._id instanceof ObjectId)) throw new Error('Invalid persisted session ObjectId');
    return { index, sessionDigest: digest(session), sessionId: session._id?.toHexString() ??
      digest({ version: 1, eventId: event._id!.toHexString(), originalDigest, index }).slice(0, 24), assigned: !session._id };
  });
  if (new Set(entries.map(entry => entry.sessionId)).size !== entries.length) throw new Error('Duplicate session references require review');
  const mapped: IEvent = { ...event, sessions: (event.sessions ?? []).map((session, index) => ({ ...session, _id: new ObjectId(entries[index].sessionId) })) as IEvent['sessions'] };
  return { eventId: event._id!.toHexString(), originalDigest, mappedDigest: eventHistoryDigest(mapped), entries };
}

/** Internal reviewed migration primitive. No source fetching, metrics, attendance or plan writes.
 * Accepts only exact original snapshot or exact already-mapped snapshot; partial edits fail closed.
 */
export async function applySessionReferences(plan: SessionReferencePlan, db: Db): Promise<void> {
  const session = db.client.startSession();
  try {
    await session.withTransaction(async () => {
      const event = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(plan.eventId) }, { session });
      if (!event) throw new Error('Missing session mapping event');
      if (eventHistoryDigest(event) === plan.mappedDigest) return;
      if (eventHistoryDigest(event) !== plan.originalDigest || event.sessions.length !== plan.entries.length) throw new Error('Stale session mapping input');
      const expected = planSessionReferences(event);
      if (digest(expected) !== digest(plan)) throw new Error('Forged session reference mapping');
      const sessions = event.sessions.map((row, index) => ({ ...row, _id: new ObjectId(plan.entries[index].sessionId) }));
      await db.collection<IEvent>('events').updateOne({ _id: event._id }, { $set: { sessions: sessions as IEvent['sessions'] }, $inc: { attendeeIdentityRevision: 1 } }, { session });
    });
  } finally { await session.endSession(); }
}
