import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { getEventStats } from '@/lib/stats';
import { assignSessionIds } from '@/lib/sessionIds';
import { updateSession } from '@/server/repositories/sessionRepository';

describe('hands-on event attendance', () => {
  it('defaults new session writes to false, preserves true, rejects non-booleans', () => {
    expect(assignSessionIds([{}, { handsOn: true }, { handsOn: false }]).map(s => s.handsOn)).toEqual([false, true, false]);
    expect(() => assignSessionIds([{ handsOn: 'true' }])).toThrow('boolean');
  });
  it('sums each qualifying event once, includes pinned totals, and respects fiscal/quarter filters', async () => {
    const db = await getDb();
    await db.collection('events').insertMany([
      { name: 'Two labs', period: { fiscalYear: 'FY27', quarter: 'Q1' }, sessions: [{ handsOn: true }, { handsOn: true }], report: { attendees: { total: 777, totalIsManual: true } } },
      { name: 'Presentation', period: { fiscalYear: 'FY27', quarter: 'Q1' }, sessions: [{}], report: { attendees: { total: 10 } } },
      { name: 'Other quarter', period: { fiscalYear: 'FY27', quarter: 'Q2' }, sessions: [{ handsOn: true }], report: { attendees: { total: 20 } } },
      { name: 'Other year', period: { fiscalYear: 'FY26', quarter: 'Q1' }, sessions: [{ handsOn: true }], report: { attendees: { total: 50 } } },
    ]);
    expect((await getEventStats('FY27', 'Q1')).attendees.handsOn).toBe(777);
    expect((await getEventStats('FY27')).attendees.handsOn).toBe(797);
    expect((await getEventStats('FY99')).attendees.handsOn).toBe(0);
  });
  it('persists explicit true/false edits on a session', async () => {
    const db = await getDb(); const sessionId = new ObjectId();
    const eventId = (await db.collection('events').insertOne({ sessions: [{ _id: sessionId, handsOn: false }] })).insertedId;
    expect((await updateSession(String(eventId), String(sessionId), { handsOn: true }))!.handsOn).toBe(true);
    expect((await updateSession(String(eventId), String(sessionId), { handsOn: false }))!.handsOn).toBe(false);
    await expect(updateSession(String(eventId), String(sessionId), { handsOn: 'true' as unknown as boolean })).rejects.toThrow('boolean');
  });
});
