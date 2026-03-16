/**
 * Imports DadelArquitectoyDesarrolladorBCI.csv attendance for:
 * - Day 1: event 69b84da9db5bba4f8d1c9f09  (ATTENDED DAY 1 = TRUE)
 * - Day 2: event 69b84dba0a93674b5f991992  (ATTENDED DAY 2 = TRUE)
 *
 * CSV columns (0-indexed):
 *   0: row#  1: ATTENDED DAY 1  2: ATTENDED DAY 2
 *   3: First Name  4: Last Name  5: Email  6: Full Name (sometimes missing)
 *   7+: RSVP time, status, sessions, lists, phone, Company, Job Title, Country…
 *
 * Engagement is set to 'meaningful' (no badge data in this CSV).
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import * as fs from 'fs';
import { recalculatePlansForEvent } from '@/lib/plans';

config({ path: '.env.local' });

const DAY1_EVENT_ID = '69b84da9db5bba4f8d1c9f09';
const DAY2_EVENT_ID = '69b84dba0a93674b5f991992';

interface Row {
  day1: boolean;
  day2: boolean;
  firstName: string;
  lastName: string;
  email: string;
  company: string;
  jobTitle: string;
}

function parseCSV(content: string): Row[] {
  const lines = content.trim().split('\n').slice(1); // skip header
  const rows: Row[] = [];

  for (const line of lines) {
    if (!line.trim()) continue;

    const fields: string[] = [];
    let cur = '';
    let inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { fields.push(cur); cur = ''; continue; }
      cur += ch;
    }
    fields.push(cur);

    const email = fields[5]?.trim().toLowerCase() ?? '';
    if (!email || !email.includes('@')) continue;

    // Company is at index 12, Job Title at index 13 — but some rows are shifted
    // when Full Name (index 6) is missing. Detect: if fields[7] looks like a date
    // (contains '-' and ':'), Full Name is missing and everything shifts left by 1.
    let companyIdx = 12;
    let jobTitleIdx = 13;
    if (fields[6] && /\d{4}-\d{2}/.test(fields[6])) {
      // Full Name missing, date appeared at index 6 → company/title shift left by 1
      companyIdx = 11;
      jobTitleIdx = 12;
    }

    rows.push({
      day1: fields[1]?.trim().toUpperCase() === 'TRUE',
      day2: fields[2]?.trim().toUpperCase() === 'TRUE',
      firstName: fields[3]?.trim() ?? '',
      lastName:  fields[4]?.trim() ?? '',
      email,
      company:  fields[companyIdx]?.trim() ?? '',
      jobTitle: fields[jobTitleIdx]?.trim() ?? '',
    });
  }

  return rows;
}

function toTitleCase(name: string): string {
  return name.trim().replace(/\S+/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
}

async function upsertAttendee(
  db: ReturnType<MongoClient['db']>,
  row: Row
): Promise<{ id: ObjectId; wasNew: boolean }> {
  const name = toTitleCase(`${row.firstName} ${row.lastName}`.trim());
  const existing = await db.collection('attendees').findOne({ emails: row.email });

  if (existing) {
    const upd: Record<string, unknown> = {};
    if (name && name.length > (existing.name?.length ?? 0)) upd.name = name;
    if (row.company && (!existing.company || existing.company.length < row.company.length)) upd.company = row.company;
    if (row.jobTitle && (!existing.jobTitle || existing.jobTitle.length < row.jobTitle.length)) upd.jobTitle = row.jobTitle;
    if (Object.keys(upd).length) {
      await db.collection('attendees').updateOne({ _id: existing._id }, { $set: upd });
    }
    return { id: existing._id as ObjectId, wasNew: false };
  }

  const result = await db.collection('attendees').insertOne({
    name,
    emails: [row.email],
    company: row.company,
    jobTitle: row.jobTitle,
  });
  return { id: result.insertedId, wasNew: true };
}

async function importForEvent(
  db: ReturnType<MongoClient['db']>,
  eventId: string,
  rows: Row[],
  dayLabel: string
) {
  console.log(`\n--- ${dayLabel} (${eventId}) ---`);
  const eventAttendees: { attendeeId: ObjectId; engagement: 'meaningful' }[] = [];
  let newCount = 0;
  let updCount = 0;

  for (const row of rows) {
    const { id, wasNew } = await upsertAttendee(db, row);
    if (wasNew) newCount++; else updCount++;
    eventAttendees.push({ attendeeId: id, engagement: 'meaningful' });
  }

  await db.collection('events').updateOne(
    { _id: new ObjectId(eventId) },
    {
      $set: {
        eventAttendees,
        'report.attendees.total': eventAttendees.length,
      },
    }
  );

  console.log(`  Attendees set : ${eventAttendees.length}`);
  console.log(`  New records   : ${newCount}`);
  console.log(`  Updated       : ${updCount}`);

  console.log(`  Recalculating plans...`);
  await recalculatePlansForEvent(eventId);
  console.log(`  ✓ Done`);
}

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const rows = parseCSV(
    fs.readFileSync('assets/DadelArquitectoyDesarrolladorBCI.csv', 'utf-8')
  );

  const day1Rows = rows.filter(r => r.day1);
  const day2Rows = rows.filter(r => r.day2);

  console.log(`Total rows parsed : ${rows.length}`);
  console.log(`Day 1 attendees   : ${day1Rows.length}`);
  console.log(`Day 2 attendees   : ${day2Rows.length}`);

  await importForEvent(db, DAY1_EVENT_ID, day1Rows, 'Day 1');
  await importForEvent(db, DAY2_EVENT_ID, day2Rows, 'Day 2');

  console.log('\n=== IMPORT COMPLETE ===');
  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
