import { config } from 'dotenv';
config({ path: '.env.local' });
import { readFileSync } from 'fs';
import { MongoClient } from 'mongodb';
import { DB_NAME } from '@/lib/db';

const TEASER = `In Q1 FY27, MongoDB's LATAM Developer Relations team ran 11 enablement events across four enterprise accounts in Argentina and Chile — reaching 568 professionals, 56% of whom earned verified MongoDB skill badges. NPS scores for in-person events averaged 91.5 out of 100, with one event hitting 97. This report covers what the numbers mean, what drove them, and the delivery model behind results that are worth replicating.`;

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db(DB_NAME);

  const content = readFileSync('assets/latam-enablement-report-fy27q1.md', 'utf-8');

  const existing = await db.collection('reports').findOne({ slug: 'fy27-q1-latam-enablement' });
  if (existing) {
    console.log('Report already exists, updating content and teaser...');
    await db.collection('reports').updateOne(
      { slug: 'fy27-q1-latam-enablement' },
      { $set: { content, teaser: TEASER, updatedAt: new Date() } }
    );
    console.log('Updated.');
  } else {
    await db.collection('reports').insertOne({
      slug: 'fy27-q1-latam-enablement',
      title: 'MongoDB LATAM Enablement Report — FY27 Q1',
      teaser: TEASER,
      content,
      status: 'draft',
      period: { fiscalYear: 'FY27', quarter: 'Q1', label: 'FY27 Q1 · LATAM' },
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log('Report created as draft.');
  }

  await client.close();
  process.exit(0);
}
main().catch(err => { console.error(err); process.exit(1); });
