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

  it('approve merges the earner email into the attendee record', async () => {
    const res = await resolve({ attendeeId: attendeeId.toString(), badgedUserEmails: [EARNER_EMAIL], action: 'approve' });
    expect(res.status).toBe(200);

    const db = await getDb();
    const attendee = await db.collection('attendees').findOne({ _id: attendeeId });
    expect(attendee!.emails).toContain(EARNER_EMAIL);
  });

  it('reject records the (earner → attendee) pair as rejected', async () => {
    const res = await resolve({ attendeeId: attendeeId.toString(), badgedUserEmails: [EARNER_EMAIL], action: 'reject' });
    expect(res.status).toBe(200);

    const db = await getDb();
    const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
    expect(event!.rejectedMatches).toEqual([{ attendeeId: attendeeId.toString(), earnerEmail: EARNER_EMAIL }]);

    // The attendee must NOT have gained the earner email on reject.
    const attendee = await db.collection('attendees').findOne({ _id: attendeeId });
    expect(attendee!.emails).not.toContain(EARNER_EMAIL);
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
