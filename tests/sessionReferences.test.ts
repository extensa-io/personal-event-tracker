import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { planSessionReferences, applySessionReferences } from '@/lib/attendees/sessionReferences';
import { assignSessionIds } from '@/lib/sessionIds';
import type { IEvent } from '@/server/models/event';
async function fixture() {
  const db = await getDb();
  const event = { _id: new ObjectId(), sessions: [{ link: 'same' }, { link: 'same' }], report: { attendees: { total: 777, totalIsManual: true } } } as unknown as IEvent;
  await db.collection('events').insertOne(event); return { db, event };
}
describe('Stable reviewed session references', () => {
  it('maps identical occurrences distinctly/deterministically and never changes totals', async () => {
    const { db, event } = await fixture(); const plan = planSessionReferences(event);
    expect(plan).toEqual(planSessionReferences(event)); expect(plan.entries[0].sessionId).not.toBe(plan.entries[1].sessionId);
    await applySessionReferences(plan, db); await applySessionReferences(plan, db);
    const persisted = (await db.collection<IEvent>('events').findOne({ _id: event._id }))!;
    expect(persisted.sessions.every(session => session._id instanceof ObjectId)).toBe(true);
    expect(persisted.report?.attendees?.total).toBe(777); expect(persisted.attendeeIdentityRevision).toBe(1);
  });
  it('retains existing keys and refuses edited/reordered source snapshots or forged mappings', async () => {
    const { db, event } = await fixture();
    event.sessions[0]._id = new ObjectId();
    await db.collection('events').replaceOne({ _id: event._id }, event);
    const plan = planSessionReferences(event); expect(plan.entries[0].sessionId).toBe(event.sessions[0]._id.toHexString());
    const forged = { ...plan, entries: plan.entries.map(entry => ({ ...entry, sessionId: new ObjectId().toHexString() })) };
    await expect(applySessionReferences(forged, db)).rejects.toThrow('Forged');
    await db.collection('events').updateOne({ _id: event._id }, { $set: { 'sessions.0.link': 'edited' } });
    await expect(applySessionReferences(plan, db)).rejects.toThrow('Stale');
  });
  it('new-write helper preserves explicit keys across edits and rejects duplicate keys', () => {
    const id = new ObjectId(); const mapped = assignSessionIds([{ _id: id.toHexString() }, {}]);
    expect(mapped[0]._id).toEqual(id); expect(mapped[1]._id).toBeInstanceOf(ObjectId);
    expect(assignSessionIds(mapped).map(s => s._id)).toEqual(mapped.map(s => s._id));
    expect(() => assignSessionIds([{ _id: id }, { _id: id }])).toThrow('Duplicate');
  });
});
