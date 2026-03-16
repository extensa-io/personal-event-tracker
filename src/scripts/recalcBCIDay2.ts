/**
 * Re-imports attendees for BCI Day 2 (69b84dba0a93674b5f991992) from the CSV
 * and recalculates engagement + plans.
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import * as fs from 'fs';
import { recalculatePlansForEvent } from '@/lib/plans';
import { recalculateEngagementFromBadges } from '@/server/repositories/attendeeRepository';
import { IEvent } from '@/server/models/event';

config({ path: '.env.local' });

const EVENT_ID = '69b84dba0a93674b5f991992';

function parseRow(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQ = false;
  for (const ch of line) {
    if (ch === '"') { inQ = !inQ; continue; }
    if (ch === ',' && !inQ) { fields.push(cur); cur = ''; continue; }
    cur += ch;
  }
  fields.push(cur);
  return fields;
}

function toTitleCase(name: string): string {
  return name.trim().replace(/\S+/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
}

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const lines = fs.readFileSync('assets/DadelArquitectoyDesarrolladorBCI.csv', 'utf-8').trim().split('\n').slice(1);

  const day2Rows = lines
    .map(l => parseRow(l))
    .filter(f => f[2]?.trim().toUpperCase() === 'TRUE' && f[5]?.trim().includes('@'));

  console.log(`Day 2 rows from CSV: ${day2Rows.length}`);

  const eventAttendees: { attendeeId: ObjectId; engagement: 'meaningful' }[] = [];

  for (const fields of day2Rows) {
    const email = fields[5].trim().toLowerCase();
    const firstName = fields[3].trim();
    const lastName  = fields[4].trim();
    const name = toTitleCase(`${firstName} ${lastName}`);

    let companyIdx = 12, jobTitleIdx = 13;
    if (fields[6] && /\d{4}-\d{2}/.test(fields[6])) { companyIdx = 11; jobTitleIdx = 12; }
    const company  = fields[companyIdx]?.trim() ?? '';
    const jobTitle = fields[jobTitleIdx]?.trim() ?? '';

    const existing = await db.collection('attendees').findOne({ emails: email });
    if (existing) {
      eventAttendees.push({ attendeeId: existing._id as ObjectId, engagement: 'meaningful' });
    } else {
      const result = await db.collection('attendees').insertOne({ name, emails: [email], company, jobTitle });
      eventAttendees.push({ attendeeId: result.insertedId, engagement: 'meaningful' });
    }
  }

  // Recalculate engagement based on existing badgedUsers
  const event = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(EVENT_ID) });
  let finalAttendees = eventAttendees;
  let badgedCount = 0;
  if (event?.badgedUsers?.length) {
    finalAttendees = await recalculateEngagementFromBadges(eventAttendees, event.badgedUsers) as { attendeeId: ObjectId; engagement: 'meaningful' }[];
    badgedCount = finalAttendees.filter(a => (a.engagement as string) === 'premium').length;
  }

  await db.collection('events').updateOne(
    { _id: new ObjectId(EVENT_ID) },
    {
      $set: {
        eventAttendees: finalAttendees,
        'report.attendees.total': finalAttendees.length,
        'report.attendees.badged': badgedCount,
      },
    }
  );

  console.log(`  eventAttendees set : ${finalAttendees.length}`);
  console.log(`  badged (premium)   : ${badgedCount}`);
  console.log(`  meaningful         : ${finalAttendees.length - badgedCount}`);

  await recalculatePlansForEvent(EVENT_ID);
  console.log('Plans recalculated. Done.');

  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
