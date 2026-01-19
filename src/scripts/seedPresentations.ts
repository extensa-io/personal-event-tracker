import { config } from 'dotenv';
import { MongoClient } from 'mongodb';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;

if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

const PRESENTATIONS = [
  'MongoDB Overview',
  'Data Modeling and Schema Design Patterns for MongoDB',
  'Simplify Data Processing with the MongoDB Aggregation Framework',
  'Creating Compelling Search Experiences: Exploring MongoDB\'s Advanced Search Features',
  'Data Modeling for RDBMS Professionals',
  'Moving Data to MongoDB with Relational Migrator',
  'From SQL to the MongoDB Query API',
  'Vector Search: Beginner to Pro',
  'Building RAG Apps Using MongoDB',
  'The A to Z of Building AI Agents',
];

async function main() {
  const client = new MongoClient(uri!);

  try {
    await client.connect();
    const db = client.db('personal_event_tracker');
    const collection = db.collection('presentations');

    let created = 0;
    let existing = 0;

    for (const name of PRESENTATIONS) {
      const exists = await collection.findOne({ name });
      if (!exists) {
        await collection.insertOne({
          name,
          isActive: true,
          createdAt: new Date(),
        });
        created++;
        console.log(`Created: ${name}`);
      } else {
        existing++;
      }
    }

    console.log('\nSeed complete!');
    console.log(`Created: ${created} presentations`);
    console.log(`Already existed: ${existing} presentations`);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
