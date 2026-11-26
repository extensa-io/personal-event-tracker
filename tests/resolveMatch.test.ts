import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { createTestApiKey, createMockRequest, authHeader } from './helpers';
import { POST } from '@/app/api/events/[id]/resolve-match/route';
import { EventType, EventStatus, Region } from '@/server/models/enums';

describe('Resolve possible badge-earner match', () => {
  let apiKey: string;
  let eventId: string;
  let attendeeId: ObjectId;

  const EARNER_EMAIL = 'ooiench@mfcgd.com';

  beforeEach(async () => {
    apiKey = await createTestApiKey();
    const db = await getDb();

    const attendee = await db.collection('attendees').insertOne({
      name: 'Chris Ooi',
      emails: ['christopher_ooienshen@manulife.ca'],
      company: 'Manulife',
      jobTitle: 'SWE',
    });
    attendeeId = attendee.insertedId;

    // No badge links in sessions → syncEventBadges returns early without the
    // external skills DB, keeping this test deterministic.
    const event = await db.collection('events').insertOne({
      name: 'Test Event',
      type: EventType.IndustryEvent,
      status: EventStatus.Completed,
      location: { virtual: false, city: 'Waterloo', country: 'Canada', region: Region.AMER },
      period: { date: '2026-06-01', fiscalYear: 'FY26' },
      sessions: [],
      eventAttendees: [{ attendeeId, engagement: 'meaningful' }],
      possibleMatches: [{
        badgedUserName: 'Chris O',
        badgedUserEmails: [EARNER_EMAIL],
        badges: ['Building RAG Apps Using MongoDB'],
        attendeeId: attendeeId.toString(),
        attendeeName: 'Chris Ooi',
        attendeeEmail: 'christopher_ooienshen@manulife.ca',
        confidence: 78,
      }],
    });
    eventId = event.insertedId.toString();
  });

  function resolve(body: object) {
    const request = createMockRequest(`/api/events/${eventId}/resolve-match`, {
      method: 'POST',
      headers: authHeader(apiKey),
      body,
    });
    return POST(request, { params: Promise.resolve({ id: eventId }) });
  }

  it('does not duplicate an existing attendee when assigning an earner as new', async () => {
    const db = await getDb();
    const emails = ['christopher_ooienshen@manulife.ca'];
    await db.collection('events').updateOne({ _id: new ObjectId(eventId) }, { $set: {
      badgedUsers: [{ name: 'Chris Ooi', emails, badges: ['Single badge'] }],
    } });
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await resolve({ assignments: [{ emails, attendeeId: 'new' }] });
      expect(res.status).toBe(200);
      const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
      expect(event!.eventAttendees).toHaveLength(1);
      expect(event!.report.attendees.badgedAttendees).toBe(1);
      expect(event!.report.attendees.badgesByAttendees).toBe(1);
    }
  });

  it('repairs duplicate roster rows when recalculating single-badge attribution', async () => {
    const db = await getDb();
    const emails = ['christopher_ooienshen@manulife.ca'];
    await db.collection('events').updateOne({ _id: new ObjectId(eventId) }, { $set: {
      eventAttendees: [
        { attendeeId, engagement: 'low' }, { attendeeId, engagement: 'premium' },
      ],
      zoomStats: {},
      badgedUsers: [{ name: 'Chris Ooi', emails, badges: ['Single badge'] }],
    } });
    const res = await resolve({ assignments: [{ emails, attendeeId: attendeeId.toString() }] });
    expect(res.status).toBe(200);
    const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
    expect(event!.eventAttendees).toHaveLength(1);
    expect(event!.eventAttendees[0].engagement).toBe('premium');
    expect(event!.report.attendees.badgedAttendees).toBe(1);
    expect(event!.report.attendees.badgesByAttendees).toBe(1);
  });

  it('approve merges the earner email into the attendee record', async () => {
    const res = await resolve({ attendeeId: attendeeId.toString(), badgedUserEmails: [EARNER_EMAIL], action: 'approve' });
    expect(res.status).toBe(200);

    const db = await getDb();
    const attendee = await db.collection('attendees').findOne({ _id: attendeeId });
    expect(attendee!.emails).toContain(EARNER_EMAIL);
  });

  it('applies multiple decisions together', async () => {
    const db = await getDb();
    const secondAttendee = await db.collection('attendees').insertOne({
      name: 'Chris Ooi 2', emails: ['second@example.com'], company: '', jobTitle: '',
    });
    await db.collection('events').updateOne(
      { _id: new ObjectId(eventId) },
      { $push: { possibleMatches: {
        badgedUserName: 'Chris O',
        badgedUserEmails: ['second-earner@example.com'],
        badges: ['Another Badge'],
        attendeeId: secondAttendee.insertedId.toString(),
        attendeeName: 'Chris Ooi 2',
        attendeeEmail: 'second@example.com',
        confidence: 70,
      } } } as never
    );

    const res = await resolve({ resolutions: [
      { attendeeId: attendeeId.toString(), badgedUserEmails: [EARNER_EMAIL], action: 'reject' },
      { attendeeId: secondAttendee.insertedId.toString(), badgedUserEmails: ['second-earner@example.com'], action: 'reject' },
    ] });
    expect(res.status).toBe(200);

    const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
    expect(event!.rejectedMatches).toHaveLength(2);
    expect(event!.possibleMatches).toEqual([]);
    expect(event!.unlinkedEarners).toHaveLength(2);
  });

  it('reject records the (earner → attendee) pair as rejected', async () => {
    const res = await resolve({ attendeeId: attendeeId.toString(), badgedUserEmails: [EARNER_EMAIL], action: 'reject' });
    expect(res.status).toBe(200);

    const db = await getDb();
    const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
    expect(event!.rejectedMatches).toEqual([{ attendeeId: attendeeId.toString(), earnerEmail: EARNER_EMAIL }]);
    expect(event!.possibleMatches).toEqual([]);
    expect(event!.unlinkedEarners).toEqual([{
      name: 'Chris O',
      emails: [EARNER_EMAIL],
      badges: ['Building RAG Apps Using MongoDB'],
    }]);

    // The attendee must NOT have gained the earner email on reject.
    const attendee = await db.collection('attendees').findOne({ _id: attendeeId });
    expect(attendee!.emails).not.toContain(EARNER_EMAIL);
  });

  it('stores human-reviewed earner assignments scoped to this event', async () => {
    const db = await getDb();
    await db.collection('events').updateOne(
      { _id: new ObjectId(eventId) },
      { $set: { badgedUsers: [{ name: 'Chris O', emails: [EARNER_EMAIL], badges: ['Indexing'] }] } }
    );
    const res = await resolve({ assignments: [{ emails: [EARNER_EMAIL], attendeeId: attendeeId.toString() }] });
    expect(res.status).toBe(200);

    const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
    expect(event!.badgeEarnerAssignments).toEqual([{ emails: [EARNER_EMAIL], attendeeId: attendeeId.toString() }]);
    expect(event!.report.attendees.badgedAttendees).toBe(1);
    expect(event!.report.attendees.badgesByAttendees).toBe(1);
  });

  it('rejects an invalid action', async () => {
    const res = await resolve({ attendeeId: attendeeId.toString(), badgedUserEmails: [EARNER_EMAIL], action: 'maybe' });
    expect(res.status).toBe(400);
  });

  it('requires a valid attendeeId', async () => {
    const res = await resolve({ attendeeId: 'not-an-id', badgedUserEmails: [EARNER_EMAIL], action: 'approve' });
    expect(res.status).toBe(400);
  });
});
