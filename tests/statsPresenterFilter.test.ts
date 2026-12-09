import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { getEventStats } from '@/lib/stats';

const selected = 'Néstor Daza';
const other = 'Diana Esteves';

function session(presenter: string, badge: string, totalEarned: number) {
  return {
    presenter: { name: presenter, role: 'Developer Advocate' },
    presentation: { name: presenter === selected ? 'Vector Search' : 'Other presentation' },
    badges: [{ name: badge, totalEarned }],
  };
}

function report(total: number, badgedAttendees: number, totalBadges: number, nps: number, csat: number, betterEquipped: number) {
  return { attendees: { total, totalIsManual: true, badgedAttendees, totalBadges }, nps, csat, betterEquipped };
}

describe('stats presenter filters', () => {
  beforeEach(async () => {
    const db = await getDb();
    const alice = new ObjectId();
    const bob = new ObjectId();
    await db.collection('attendees').insertMany([
      { _id: alice, name: 'Alice', emails: ['alice@example.com', 'alice.alt@example.com'] },
      { _id: bob, name: 'Bob', emails: ['bob@example.com'] },
    ]);
    const { insertedIds } = await db.collection('events').insertMany([
      {
        name: 'Mixed presenters',
        location: { virtual: false, region: 'AMER' },
        period: { fiscalYear: 'FY27', quarter: 'Q1' },
        report: report(100, 2, 4, 80, 90, 85),
        sessions: [session(selected, 'A', 99), session(selected, 'A', 99), session(other, 'B', 66)],
        eventAttendees: [{ attendeeId: alice }, { attendeeId: bob }],
        badgedUsers: [
          { name: 'Alice', emails: ['ALICE.ALT@example.com'], badges: ['A', 'B'] },
          { name: 'Bob', emails: ['bob@example.com'], badges: ['B'] },
          // Outside earners count toward total badges, not badged attendees.
          { name: 'Outside', emails: ['outside@example.com'], badges: ['A'] },
        ],
      },
      {
        name: 'Selected presenter in Q2',
        location: { virtual: true, region: 'LATAM' },
        period: { fiscalYear: 'FY27', quarter: 'Q2' },
        report: report(20, 1, 1, 60, 70, 75),
        sessions: [session(selected, 'A', 1)],
        eventAttendees: [{ attendeeId: bob }],
        badgedUsers: [{ name: 'Bob', emails: ['bob@example.com'], badges: ['A'] }],
      },
      {
        name: 'Other presenter only',
        location: { virtual: true, region: 'EMEA' },
        period: { fiscalYear: 'FY27', quarter: 'Q1' },
        report: report(500, 5, 5, 10, 20, 30),
        sessions: [session(other, 'B', 5)],
      },
      {
        name: 'Selected presenter in another FY',
        period: { fiscalYear: 'FY26', quarter: 'Q1' },
        report: report(900, 90, 90, 1, 2, 3),
        sessions: [session(selected, 'A', 90)],
      },
    ]);
    await db.collection('enablementPlans').insertMany([
      { name: 'Spans quarters', eventIds: [insertedIds[0], insertedIds[1]] },
      { name: 'Q2 only', eventIds: [insertedIds[1]] },
      { name: 'Other presenter', eventIds: [insertedIds[2]] },
      { name: 'Other fiscal year', eventIds: [insertedIds[3]] },
      { name: 'Empty plan', eventIds: [] },
    ]);
  });

  it('scopes every card to matching events and badge earners to selected sessions', async () => {
    const stats = await getEventStats('FY27', 'All', selected);
    expect(stats).toMatchObject({
      selectedPresenter: selected,
      eventCount: 2,
      enablementPlanCount: 2,
      nps: 70,
      csat: 80,
      betterEquipped: 80,
      attendees: { total: 120, badgedAttendees: 2, totalBadges: 3 },
      sessionDetails: [{ presentationName: 'Vector Search', timesPresented: 3, inPerson: 2, virtual: 1 }],
      presented: { timesPresented: 3, inPerson: 2, virtual: 1 },
      eventTotals: { total: 2, inPerson: 1, virtual: 1 },
      eventsByRegion: [
        { region: 'AMER', total: 1, inPerson: 1, virtual: 0 },
        { region: 'LATAM', total: 1, inPerson: 0, virtual: 1 },
      ],
    });
    // Repeated sessions do not double-count event attendance or earners.
    expect(stats.presenterStats).toHaveLength(1);
    expect(stats.presenterStats[0]).toMatchObject({
      name: selected, sessionCount: 3, totalAttendees: 120, badgedAttendees: 2,
      presented: { timesPresented: 3, inPerson: 2, virtual: 1 },
    });
  });

  it('intersects fiscal year, quarter and presenter filters', async () => {
    const stats = await getEventStats('FY27', 'Q1', selected);
    expect(stats).toMatchObject({
      eventCount: 1, enablementPlanCount: 1, nps: 80, csat: 90, betterEquipped: 85,
      attendees: { total: 100, badgedAttendees: 1, totalBadges: 2 },
      sessionDetails: [{ presentationName: 'Vector Search', timesPresented: 2, inPerson: 2, virtual: 0 }],
      presented: { timesPresented: 2, inPerson: 2, virtual: 0 },
      eventTotals: { total: 1, inPerson: 1, virtual: 0 },
      eventsByRegion: [{ region: 'AMER', total: 1, inPerson: 1, virtual: 0 }],
    });
  });

  it('returns zero cards and empty tables when the presenter has no matching sessions', async () => {
    const stats = await getEventStats('FY27', 'Q1', 'No matching presenter');
    expect(stats).toEqual({
      eventCount: 0, enablementPlanCount: 0, nps: 0, csat: 0, betterEquipped: 0,
      attendees: { total: 0, handsOn: 0, unique: 0, badgedAttendees: 0, totalBadges: 0 },
      selectedPresenter: 'No matching presenter', sessionDetails: [], presenterStats: [],
      presented: { timesPresented: 0, inPerson: 0, virtual: 0 },
      eventTotals: { total: 0, inPerson: 0, virtual: 0 }, eventsByRegion: [],
    });
  });

  it('restores period-wide stored metrics when the presenter filter is cleared', async () => {
    const all = await getEventStats('FY27', 'All', 'All');
    expect(all).toEqual(await getEventStats('FY27'));
    expect(all).toMatchObject({
      eventCount: 3, enablementPlanCount: 3, nps: 50, csat: 60, betterEquipped: 63,
      attendees: { total: 620, badgedAttendees: 8, totalBadges: 10 },
      presented: { timesPresented: 5, inPerson: 3, virtual: 2 },
      eventTotals: { total: 3, inPerson: 1, virtual: 2 },
      eventsByRegion: [
        { region: 'AMER', total: 1, inPerson: 1, virtual: 0 },
        { region: 'EMEA', total: 1, inPerson: 0, virtual: 1 },
        { region: 'LATAM', total: 1, inPerson: 0, virtual: 1 },
      ],
    });
    expect(all.selectedPresenter).toBeUndefined();
    expect(all.sessionDetails).toBeUndefined();
  });

  it('includes matching sessions without badges or surveys, without retaining unrelated metrics', async () => {
    const db = await getDb();
    await db.collection('events').insertOne({
      period: { fiscalYear: 'FY27', quarter: 'Q3' },
      report: { attendees: { total: 15, badgedAttendees: 10, totalBadges: 10 } },
      sessions: [{ presenter: { name: selected }, presentation: { name: 'No badge' }, badges: [] }],
    });
    const stats = await getEventStats('FY27', 'Q3', selected);
    expect(stats).toMatchObject({
      eventCount: 1, enablementPlanCount: 0, nps: 0, csat: 0, betterEquipped: 0,
      attendees: { total: 15, badgedAttendees: 0, totalBadges: 0 },
      sessionDetails: [{ presentationName: 'No badge', timesPresented: 1, inPerson: 1, virtual: 0 }],
      eventsByRegion: [{ region: 'Unknown', total: 1, inPerson: 1, virtual: 0 }],
    });
  });
});
