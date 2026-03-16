/**
 * Patches galicia1_enriched.csv by:
 *  1. Resolving "Marco P." → Marco Antonio Popovich
 *  2. Resolving "JC Bejarano" → Juan Carlos Bejarano
 *  3. Adding Nahuel Alvarez, Iris Palomino, Sam Patino (badged but absent from CSV)
 */
import { config } from 'dotenv';
import { MongoClient } from 'mongodb';
import * as fs from 'fs';

config({ path: '.env.local' });

const BADGE = 'MongoDB Overview: Core Concepts and Architecture';

const TARGETS = [
  { csvName: 'Marco P.',    email: 'marco.popovich@bancogalicia.com.ar' },
  { csvName: 'JC Bejarano', email: 'l0276693@bancogalicia.com.ar' },
  { csvName: null,          email: 'l0514961@bancogalicia.com.ar' },   // Nahuel Alvarez
  { csvName: null,          email: 'iris.palomino@bancogalicia.com.ar' }, // Iris Palomino
  { csvName: null,          email: 'sam.paes86@gmail.com' },            // Sam Patino
];

function q(v: string) { return `"${String(v).replace(/"/g, '""')}"`; }

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const rows: string[] = [];

  for (const t of TARGETS) {
    const doc = await db.collection('attendees').findOne({
      emails: t.email.toLowerCase(),
    }) as any;

    const name      = doc?.name ?? t.csvName ?? t.email;
    const company   = doc?.company ?? '';
    const jobTitle  = doc?.jobTitle ?? '';
    const csvName   = t.csvName ?? name;

    const row = [name, t.email, company, jobTitle, BADGE, 'badgedUsers', '1.00', csvName].map(q).join(',');
    rows.push(row);
    console.log(`  + ${name} <${t.email}> (${company || 'no company'})`);
  }

  // Append to enriched CSV
  const csvPath = 'assets/galicia1_enriched.csv';
  fs.appendFileSync(csvPath, '\n' + rows.join('\n'), 'utf-8');

  // Also fix the two unmatched rows in place
  let content = fs.readFileSync(csvPath, 'utf-8');
  // Remove the unmatched placeholder rows for Marco P. and JC Bejarano (source=none)
  const lines = content.split('\n');
  const filtered = lines.filter(l => {
    const isMarco   = l.includes('"Marco P."') && l.includes('"none"');
    const isBejarano = l.includes('"JC Bejarano"') && l.includes('"none"');
    return !isMarco && !isBejarano;
  });
  fs.writeFileSync(csvPath, filtered.join('\n'), 'utf-8');

  console.log(`\n✓ Patched ${csvPath}`);
  await client.close();
}

main().catch(console.error);
