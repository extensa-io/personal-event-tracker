import { ObjectId } from 'mongodb';

/** New writes retain explicit session references; no position/name-based identity inference.
 * Legacy records receive IDs only via the reviewed snapshot migration, not this helper.
 */
export function assignSessionIds<T extends { _id?: string | ObjectId; handsOn?: unknown }>(sessions: T[]): (Omit<T, '_id' | 'handsOn'> & { _id: ObjectId; handsOn: boolean })[] {
  const mapped = sessions.map(session => {
    const handsOn = (session as T & { handsOn?: unknown }).handsOn;
    if (handsOn !== undefined && typeof handsOn !== 'boolean') throw new Error('Session handsOn must be a boolean');
    return { ...session, handsOn: handsOn === true, _id: session._id instanceof ObjectId ? session._id : session._id ? new ObjectId(session._id) : new ObjectId() };
  });
  if (new Set(mapped.map(session => session._id.toHexString())).size !== mapped.length) throw new Error('Duplicate session IDs');
  return mapped;
}
