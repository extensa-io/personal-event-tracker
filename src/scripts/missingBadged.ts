import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import * as fs from 'fs';

config({ path: '.env.local' });

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  const event = await db.collection('events').findOne({ _id: new ObjectId('69aa0869b1cfc822233b1593') }) as any;
  const badgedUsers: { name: string; email: string; badges: string[] }[] = event.badgedUsers || [];

  const csv = fs.readFileSync('assets/galicia1_enriched.csv', 'utf-8');
  const csvEmails = new Set<string>();
  for (const line of csv.trim().split('\n').slice(1)) {
    const match = line.match(/^"[^"]*","([^"]*)"/);
    if (match && match[1]) csvEmails.add(match[1].toLowerCase());
  }

  const missing = badgedUsers.filter(u => {
    const email = u.email?.toLowerCase() ?? '';
    return !csvEmails.has(email);
  });

  console.log(`\nBadged users NOT in enriched CSV: ${missing.length} of ${badgedUsers.length}\n`);
  for (const u of missing) {
    console.log(`  - ${u.name} <${u.email}>`);
  }

  await client.close();
}

main().catch(console.error);
