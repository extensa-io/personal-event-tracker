import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { upsertAttendees } from '@/server/repositories/attendeeRepository';
import { createTestApiKey, createMockRequest, authHeader } from './helpers';
import { POST } from '@/app/api/events/[id]/import-attendees/route';
import { EventType, EventStatus, Region } from '@/server/models/enums';

describe('Import Attendees (CSV)', () => {
  let apiKey: string;
  let eventId: string;

  beforeEach(async () => {
    apiKey = await createTestApiKey();
    const db = await getDb();
    const result = await db.collection('events').insertOne({
      name: 'Test Event',
      type: EventType.IndustryEvent,
      status: EventStatus.Completed,
      location: { virtual: false, city: 'NYC', country: 'USA', region: Region.AMER },
      period: { date: '2025-01-01', fiscalYear: 'FY25' },
    });
    eventId = result.insertedId.toString();
  });

  function makeCSV(rows: { status: string; name: string; email: string }[]): string {
    const header = 'Status,Full Name,Email,Custom: Company,Custom: Job Title';
    const lines = rows.map(r => `${r.status},${r.name},${r.email},Acme,Engineer`);
    return [header, ...lines].join('\n');
  }

  // The column mapping Claude would return for the makeCSV layout. Passing it
  // explicitly drives the deterministic apply phase without a live AI call (the
  // AI analyse phase is exercised separately via the lib tests / try script).
  const MAPPING = {
    valid: true,
    reason: '',
    nameCol: 1,
    firstNameCol: null,
    lastNameCol: null,
    emailCol: 2,
    companyCol: 3,
    jobTitleCol: 4,
    attendanceCol: 0,
    attendedValues: ['Checked In', 'checked_in'],
    hasAttendanceSignal: true,
  };

  async function importCSV(csvContent: string, mapping: unknown = MAPPING) {
    const request = createMockRequest(`/api/events/${eventId}/import-attendees`, {
      method: 'POST',
      headers: authHeader(apiKey),
      body: { csvContent, mapping },
    });
    return POST(request, { params: Promise.resolve({ id: eventId }) });
  }

  async function getEventAttendees() {
    const db = await getDb();
    const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
    return event!.eventAttendees as Array<{ attendeeId: ObjectId; engagement: string }>;
  }

  it('preserves input order and richer duplicate profiles in concurrent upserts', async () => {
    const input = (name: string, email: string, company = '') => ({ name, email, company, jobTitle: '' });
    const ids = await upsertAttendees([
      input('Alice', 'alice@test.com'), input('Bob', 'bob@test.com'),
      input('Skip', ''), input('Staff', 'staff@mongodb.com'),
      input('Alice Example', ' ALICE@test.com ', 'Example Inc'),
      input('Al', 'alice@test.com', 'Ex'),
    ]);
    expect(ids).toHaveLength(4);
    expect(ids[0].equals(ids[2])).toBe(true);
    expect(ids[0].equals(ids[3])).toBe(true);
    const db = await getDb();
    expect(await db.collection('attendees').findOne({ _id: ids[0] })).toMatchObject({
      name: 'Alice Example', company: 'Example Inc',
    });
    expect(await db.collection('attendees').findOne({ _id: ids[1] })).toMatchObject({ name: 'Bob' });
    expect(await db.collection('attendees').countDocuments()).toBe(2);
  });

  it('only imports checked-in attendees', async () => {
    const csv = makeCSV([
      { status: 'Checked In', name: 'Alice', email: 'alice@test.com' },
      { status: 'Registered', name: 'Bob', email: 'bob@test.com' },
      { status: 'No Show', name: 'Carol', email: 'carol@test.com' },
      { status: 'Checked In', name: 'Dave', email: 'dave@test.com' },
    ]);

    const response = await importCSV(csv);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meaningful).toBe(2);
    expect(body.registered).toBe(0);
    expect(body.total).toBe(2);
    expect(await getEventAttendees()).toHaveLength(2);
  });

  it('sets checked-in attendees as meaningful engagement (premium once they earn a badge)', async () => {
    const csv = makeCSV([
      { status: 'Checked In', name: 'Alice', email: 'alice@test.com' },
    ]);

    await importCSV(csv);

    const attendees = await getEventAttendees();
    expect(attendees).toHaveLength(1);
    expect(attendees[0].engagement).toBe('meaningful');
  });

  it('accepts checked_in (underscore) as a valid checked-in status', async () => {
    const csv = makeCSV([
      { status: 'checked_in', name: 'Alice', email: 'alice@test.com' },
    ]);

    const response = await importCSV(csv);
    const body = await response.json();

    expect(body.meaningful).toBe(1);
  });

  it('is case-insensitive for checked in status', async () => {
    const csv = makeCSV([
      { status: 'checked in', name: 'Alice', email: 'alice@test.com' },
      { status: 'CHECKED IN', name: 'Bob', email: 'bob@test.com' },
    ]);

    const response = await importCSV(csv);
    const body = await response.json();

    expect(body.meaningful).toBe(2);
  });

  it('returns zero totals when no one is checked in', async () => {
    const csv = makeCSV([
      { status: 'Registered', name: 'Alice', email: 'alice@test.com' },
      { status: 'No Show', name: 'Bob', email: 'bob@test.com' },
    ]);

    const response = await importCSV(csv);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.premium).toBe(0);
    expect(body.total).toBe(0);
    expect(await getEventAttendees()).toHaveLength(0);
  });

  it('does not create attendee records for non-checked-in people', async () => {
    const csv = makeCSV([
      { status: 'Checked In', name: 'Alice', email: 'alice@test.com' },
      { status: 'Registered', name: 'Bob', email: 'bob@test.com' },
    ]);

    await importCSV(csv);

    const db = await getDb();
    const allAttendees = await db.collection('attendees').find().toArray();
    expect(allAttendees).toHaveLength(1);
    expect(allAttendees[0].emails).toContain('alice@test.com');
  });

  it('replaces the attendee list on reimport', async () => {
    const csv1 = makeCSV([
      { status: 'Checked In', name: 'Alice', email: 'alice@test.com' },
      { status: 'Checked In', name: 'Bob', email: 'bob@test.com' },
    ]);
    await importCSV(csv1);
    expect(await getEventAttendees()).toHaveLength(2);

    const csv2 = makeCSV([
      { status: 'Checked In', name: 'Carol', email: 'carol@test.com' },
    ]);
    await importCSV(csv2);
    expect(await getEventAttendees()).toHaveLength(1);
  });

  function zoomCSV(): string {
    return [
      'Name,Email,Join Time,Leave Time',
      'Alice,alice@test.com,10:00 AM,11:00 AM', // full hour -> premium
      'Bob,bob@test.com,10:00 AM,10:20 AM',     // 20 min -> low
    ].join('\n');
  }

  function zoomQosCSV(rows: Array<{ name: string; email: string; joinTime: string; leaveTime: string }>): string {
    return [
      'Meeting ID,123,,,,,,,,,',
      'Meeting ID,Test Webinar,,,,,,,,,',
      'Participant,Email,Join Time,Leave Time',
      ...rows.map(row => `${row.name},${row.email},${row.joinTime},${row.leaveTime}`),
    ].join('\n');
  }

  async function postBody(body: object) {
    const request = createMockRequest(`/api/events/${eventId}/import-attendees`, {
      method: 'POST',
      headers: authHeader(apiKey),
      body,
    });
    return POST(request, { params: Promise.resolve({ id: eventId }) });
  }

  it('returns a Zoom preview without writing, then writes on confirm', async () => {
    const csvContent = zoomCSV();

    // Phase 1: preview only
    const previewRes = await postBody({ csvContent });
    const preview = await previewRes.json();
    expect(preview.applied).toBe(false);
    expect(preview.kind).toBe('zoom');
    expect(preview.zoom.premium).toBe(1);
    expect(preview.zoom.low).toBe(1);
    expect(await getEventAttendees()).toBeUndefined(); // nothing written yet

    // Phase 2: confirm and write
    const applyRes = await postBody({ csvContent, confirm: true });
    const applied = await applyRes.json();
    expect(applied.applied).toBe(true);
    expect(applied.zoomStats).toBeDefined();
    expect(await getEventAttendees()).toHaveLength(2);
  });

  it('analyzes a QoS export using its arrival wave, not the legacy local start time', async () => {
    const db = await getDb();
    await db.collection('events').updateOne({ _id: new ObjectId(eventId) }, { $set: {
      startTime: '08:35', duration: { hours: 2, minutes: 0 },
      'location.virtual': true,
    } });
    const csvContent = zoomQosCSV([
      ...Array.from({ length: 3 }, (_, i) => ({
        name: `Premium ${i}`, email: `premium${i}@test.com`, joinTime: '5:32 AM', leaveTime: '7:32 AM',
      })),
      { name: 'Meaningful', email: 'meaningful@test.com', joinTime: '5:32 AM', leaveTime: '6:32 AM' },
      { name: 'Low', email: 'low@test.com', joinTime: '5:32 AM', leaveTime: '6:20 AM' },
      { name: 'MongoDB Staff', email: 'staff@mongodb.com', joinTime: '5:32 AM', leaveTime: '7:32 AM' },
    ]);
    const preview = await (await postBody({ csvContent })).json();
    expect(preview.zoom.effectiveWindow).toEqual({ start: '5:32 AM', end: '7:32 AM' });
    expect(preview.zoom.totalParticipants).toBe(6);
    expect(preview.zoom.analyzedParticipants).toBe(5);
    expect(preview.zoom.premium).toBe(3);
    expect(preview.zoom.meaningful).toBe(1);
    expect(preview.zoom.low).toBe(1);
    expect(preview.zoom.attendanceRate).toBe(60);
    expect(preview.zoom.warnings).toEqual([]);
    expect(await getEventAttendees()).toBeUndefined();
    const applied = await (await postBody({ csvContent, confirm: true })).json();
    expect(applied.applied).toBe(true);
    expect(await getEventAttendees()).toHaveLength(5);
    const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
    expect(event!.report.attendees.total).toBe(applied.premium + applied.meaningful);
  });

  it('imports a larger self-contained QoS export and preserves tiers on reimport', async () => {
    const db = await getDb();
    await db.collection('events').updateOne({ _id: new ObjectId(eventId) }, { $set: {
      duration: { hours: 2, minutes: 0 }, 'location.virtual': true,
    } });
    const csvContent = zoomQosCSV([
      ...Array.from({ length: 40 }, (_, i) => ({
        name: `Premium ${i}`, email: `premium${i}@test.com`, joinTime: '5:32 AM', leaveTime: '7:32 AM',
      })),
      ...Array.from({ length: 30 }, (_, i) => ({
        name: `Meaningful ${i}`, email: `meaningful${i}@test.com`, joinTime: '5:32 AM', leaveTime: '6:32 AM',
      })),
      ...Array.from({ length: 30 }, (_, i) => ({
        name: `Low ${i}`, email: `low${i}@test.com`, joinTime: '5:32 AM', leaveTime: '6:20 AM',
      })),
      { name: 'MongoDB Staff', email: 'staff@mongodb.com', joinTime: '5:32 AM', leaveTime: '7:32 AM' },
    ]);
    const previewRes = await postBody({ csvContent });
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();
    expect(preview.kind).toBe('zoom');
    expect(preview.zoom.totalParticipants).toBe(101);
    expect(preview.zoom.analyzedParticipants).toBe(100);
    expect(preview.zoom.premium).toBe(40);
    expect(preview.zoom.meaningful).toBe(30);
    expect(preview.zoom.low).toBe(30);
    expect(await getEventAttendees()).toBeUndefined();

    for (let attempt = 0; attempt < 2; attempt++) {
      const applyRes = await postBody({ csvContent, confirm: true });
      expect(applyRes.status).toBe(200);
      const applied = await applyRes.json();
      expect(applied.applied).toBe(true);
      expect(applied.premium).toBe(preview.zoom.premium);
      expect(applied.meaningful).toBe(preview.zoom.meaningful);
      expect(applied.low).toBe(preview.zoom.low);
      expect(await getEventAttendees()).toHaveLength(preview.zoom.analyzedParticipants);
      const event = await db.collection('events').findOne({ _id: new ObjectId(eventId) });
      expect(event!.report.attendees.total).toBe(applied.premium + applied.meaningful);
    }
    expect(await db.collection('attendees').countDocuments()).toBe(preview.zoom.analyzedParticipants);
  });

  it('keeps Zoom tiers aligned when a participant has no email', async () => {
    const csvContent = [
      'Name,Email,Join Time,Leave Time',
      'Anonymous,,10:00 AM,11:00 AM',
      'Bob,bob@test.com,10:00 AM,10:20 AM',
      'Alice,alice@test.com,10:00 AM,11:00 AM',
    ].join('\n');
    const response = await postBody({ csvContent, confirm: true });
    expect(response.status).toBe(200);
    const applied = await response.json();
    expect(applied.premium).toBe(1);
    expect(applied.low).toBe(1);
    const db = await getDb();
    const bob = await db.collection('attendees').findOne({ emails: 'bob@test.com' });
    const rows = await getEventAttendees();
    expect(rows.find(row => row.attendeeId.equals(bob!._id))?.engagement).toBe('low');
  });

  it('rejects malformed Zoom timestamps without writing', async () => {
    const res = await postBody({ csvContent: 'Name,Email,Join Time,Leave Time\nAlice,alice@test.com,bad,11:00 AM', confirm: true });
    expect(res.status).toBe(400);
    expect(await getEventAttendees()).toBeUndefined();
  });

  it('returns 404 for a non-existent event', async () => {
    const fakeId = new ObjectId().toString();
    const request = createMockRequest(`/api/events/${fakeId}/import-attendees`, {
      method: 'POST',
      headers: authHeader(apiKey),
      body: { csvContent: makeCSV([{ status: 'Checked In', name: 'X', email: 'x@test.com' }]) },
    });
    const response = await POST(request, { params: Promise.resolve({ id: fakeId }) });
    expect(response.status).toBe(404);
  });
});
