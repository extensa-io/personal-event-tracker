/**
 * Imports galicia1_enriched.csv into event 69aa0869b1cfc822233b1593.
 * - Upserts each attendee with an email into the attendees collection
 * - Builds eventAttendees with engagement: premium (has badge) or meaningful
 * - Skips rows with no email
 * - Updates report.attendees counts
 * - Recalculates plans
 */
import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import * as fs from 'fs';
import { recalculatePlansForEvent } from '@/lib/plans';

config({ path: '.env.local' });

const EVENT_ID = '69aa0869b1cfc822233b1593';

function parseEnrichedCSV(content: string) {
  const lines = content.trim().split('\n').slice(1);
  return lines.map(line => {
    // Split on commas outside quotes
    const fields: string[] = [];
    let cur = '';
    let inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { fields.push(cur); cur = ''; continue; }
      cur += ch;
    }
    fields.push(cur);
    return {
      name:     fields[0]?.trim() ?? '',
      email:    fields[1]?.trim().toLowerCase() ?? '',
      company:  fields[2]?.trim() ?? '',
      jobTitle: fields[3]?.trim() ?? '',
      badges:   fields[4]?.trim() ? fields[4].trim().split(';') : [],
    };
  });
}

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const rows = parseEnrichedCSV(fs.readFileSync('assets/galicia1_enriched.csv', 'utf-8'));
  const toImport = rows.filter(r => r.email);
  const skipped  = rows.filter(r => !r.email);

  console.log(`\nRows with email   : ${toImport.length}`);
  console.log(`Rows without email (skipped): ${skipped.length}`);
  if (skipped.length) {
    for (const r of skipped) console.log(`  skip: ${r.name}`);
  }

  const eventAttendees: { attendeeId: ObjectId; engagement: 'premium' | 'meaningful' }[] = [];
  let upserted = 0;
  let updated  = 0;

  for (const row of toImport) {
    const existing = await db.collection('attendees').findOne({ emails: row.email });

    if (existing) {
      const upd: Record<string, unknown> = {};
      if (row.name && row.name.length > (existing.name?.length ?? 0)) upd.name = row.name;
      if (row.company && (!existing.company || existing.company.length < row.company.length)) upd.company = row.company;
      if (row.jobTitle && (!existing.jobTitle || existing.jobTitle.length < row.jobTitle.length)) upd.jobTitle = row.jobTitle;
      if (Object.keys(upd).length) {
        await db.collection('attendees').updateOne({ _id: existing._id }, { $set: upd });
        updated++;
      }
      eventAttendees.push({ attendeeId: existing._id, engagement: row.badges.length ? 'premium' : 'meaningful' });
    } else {
      const result = await db.collection('attendees').insertOne({
        name: row.name,
        emails: [row.email],
        company: row.company,
        jobTitle: row.jobTitle,
      });
      upserted++;
      eventAttendees.push({ attendeeId: result.insertedId, engagement: row.badges.length ? 'premium' : 'meaningful' });
    }
  }

  const premium    = eventAttendees.filter(a => a.engagement === 'premium').length;
  const meaningful = eventAttendees.filter(a => a.engagement === 'meaningful').length;

  // Update the event
  await db.collection('events').updateOne(
    { _id: new ObjectId(EVENT_ID) },
    {
      $set: {
        eventAttendees,
        'report.attendees.total':  toImport.length,
        'report.attendees.badged': premium,
      },
    }
  );

  console.log(`\nRecalculating plan attendees...`);
  await recalculatePlansForEvent(EVENT_ID);
  console.log(`  ✓ Done`);

  console.log(`\n${'='.repeat(50)}`);
  console.log(`IMPORT COMPLETE`);
  console.log(`${'='.repeat(50)}`);
  console.log(`  New attendee records : ${upserted}`);
  console.log(`  Updated records      : ${updated}`);
  console.log(`  Event attendees set  : ${eventAttendees.length}`);
  console.log(`    Premium (badged)   : ${premium}`);
  console.log(`    Meaningful         : ${meaningful}`);
  console.log(`  Skipped (no email)   : ${skipped.length}`);

  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
