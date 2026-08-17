/**
 * One-time data migration to unify session presentation names.
 *
 * What it does:
 *  1. Renames 3 presentations in the `presentations` collection.
 *  2. Inserts 9 new presentations (skips any that already exist).
 *  3. Walks every event's sessions and rewrites
 *       sessions[].presentation -> { _id, name }
 *     using the alias map so duplicates/typos/translations collapse to a
 *     single canonical entry, and every session ends up linked by _id.
 *
 * Idempotent: safe to run more than once.
 *
 * Usage: npx tsx src/scripts/unifyPresentations.ts
 */

import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

const RENAMES: { from: string; to: string }[] = [
  {
    from: 'Simplify Data Processing with the MongoDB Aggregation Framework',
    to: 'MongoDB Aggregation Framework',
  },
  {
    from: "Creating Compelling Search Experiences: Exploring MongoDB's Advanced Search Features",
    to: 'MongoDB Search Fundamentals',
  },
  {
    from: 'Vector Search: Beginner to Pro',
    to: 'Vector Search Fundamentals',
  },
];

const INSERTS: string[] = [
  'Advanced AI Features with VoyageAI',
  'CRUD Operations in MongoDB',
  'Designing Memory Systems for AI Agents',
  'High Availability with MongoDB',
  'Indexes, Locking and Transactions',
  'Modeling Graphs with MongoDB',
  'MongoDB Architecture Overview',
  'Schema Design Optimization',
  'Understanding Agent Memory',
];

// Map of every name currently stored on events.sessions[].presentation.name
// to its canonical presentation name. Entries whose source equals the
// canonical also appear here so the rewrite step always knows the target.
const CANONICAL: Record<string, string> = {
  // Building RAG Apps Using MongoDB
  'Building RAG Apps Using MongoDB': 'Building RAG Apps Using MongoDB',
  'RAG with MongoDB': 'Building RAG Apps Using MongoDB',
  'Construyendo aplicaciones RAG usando MongoDB': 'Building RAG Apps Using MongoDB',

  // CRUD Operations in MongoDB
  'CRUD Operations in MongoDB': 'CRUD Operations in MongoDB',

  // Data Modeling and Schema Design Patterns for MongoDB
  'Data Modeling and Schema Design Patterns for MongoDB': 'Data Modeling and Schema Design Patterns for MongoDB',
  'Schema Design Patterns and Anti-Patterns': 'Data Modeling and Schema Design Patterns for MongoDB',
  'Data Modeling for MongoDB': 'Data Modeling and Schema Design Patterns for MongoDB',
  'Relational to Document Model': 'Data Modeling and Schema Design Patterns for MongoDB',
  'Data Modeling': 'Data Modeling and Schema Design Patterns for MongoDB',

  // Data Modeling for RDBMS Professionals
  'Data Modeling for RDBMS Professionals': 'Data Modeling for RDBMS Professionals',

  // Designing Memory Systems for AI Agents
  'AI Agent Memory': 'Designing Memory Systems for AI Agents',
  'Diseño de Sistemas de Memoria para Agentes IA': 'Designing Memory Systems for AI Agents',

  // From SQL to the MongoDB Query API
  'From SQL to the MongoDB Query API': 'From SQL to the MongoDB Query API',
  'From SQL to MongoDB Query API': 'From SQL to the MongoDB Query API',

  // High Availability with MongoDB
  'High Availability with MongoDB': 'High Availability with MongoDB',

  // Indexes, Locking and Transactions
  'Indexes, Locking and Transactions': 'Indexes, Locking and Transactions',
  'Indexes and Transactions': 'Indexes, Locking and Transactions',

  // Modeling Graphs with MongoDB
  'Modeling Graphs with MongoDB': 'Modeling Graphs with MongoDB',

  // MongoDB Aggregation Framework
  'MongoDB Aggregation Framework': 'MongoDB Aggregation Framework',
  'Aggregation Pipelines': 'MongoDB Aggregation Framework',
  'Fundamentals of Data Transformation': 'MongoDB Aggregation Framework',
  'Fundamentals of data transformation': 'MongoDB Aggregation Framework',

  // MongoDB Architecture Overview
  'MongoDB Architecture Overview': 'MongoDB Architecture Overview',

  // MongoDB Overview
  'MongoDB Overview': 'MongoDB Overview',

  // MongoDB Search Fundamentals
  'MongoDB Search Fundamentals': 'MongoDB Search Fundamentals',
  'Search Fundamentals': 'MongoDB Search Fundamentals',

  // Moving Data to MongoDB with Relational Migrator
  'Moving Data to MongoDB with Relational Migrator': 'Moving Data to MongoDB with Relational Migrator',
  'Moving Data with the Relational Migrator': 'Moving Data to MongoDB with Relational Migrator',

  // Schema Design Optimization
  'Schema Design Optimization': 'Schema Design Optimization',

  // The A to Z of Building AI Agents
  'The A to Z of Building AI Agents': 'The A to Z of Building AI Agents',
  'AI Agents': 'The A to Z of Building AI Agents',
  'AI Agents with MongoDB': 'The A to Z of Building AI Agents',

  // Understanding Agent Memory
  'Understanding Agent Memory': 'Understanding Agent Memory',

  // Vector Search Fundamentals
  'Vector Search Fundamentals': 'Vector Search Fundamentals',

  // Advanced AI Features with VoyageAI
  'Advanced AI Features with VoyageAI': 'Advanced AI Features with VoyageAI',
  'Funciones Avanzadas de AI con VoyageAI': 'Advanced AI Features with VoyageAI',
};

async function main() {
  const client = new MongoClient(uri!);
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const presentations = db.collection('presentations');
    const events = db.collection('events');

    console.log('\n[1/3] Renaming presentations...');
    for (const { from, to } of RENAMES) {
      const fromDoc = await presentations.findOne({ name: from });
      const toDoc = await presentations.findOne({ name: to });

      if (!fromDoc && toDoc) {
        console.log(`  skip  (already renamed) "${from}" -> "${to}"`);
        continue;
      }
      if (!fromDoc && !toDoc) {
        console.log(`  warn  source not found: "${from}"`);
        continue;
      }
      if (fromDoc && toDoc) {
        console.log(`  warn  both names exist; leaving "${from}" untouched to avoid duplicate key`);
        continue;
      }
      await presentations.updateOne(
        { _id: fromDoc!._id },
        { $set: { name: to, isActive: true } }
      );
      console.log(`  ok    "${from}" -> "${to}"`);
    }

    console.log('\n[2/3] Inserting new presentations...');
    for (const name of INSERTS) {
      const existing = await presentations.findOne({ name });
      if (existing) {
        if (!existing.isActive) {
          await presentations.updateOne({ _id: existing._id }, { $set: { isActive: true } });
          console.log(`  ok    reactivated "${name}"`);
        } else {
          console.log(`  skip  exists "${name}"`);
        }
        continue;
      }
      await presentations.insertOne({ name, isActive: true, createdAt: new Date() });
      console.log(`  ok    inserted "${name}"`);
    }

    console.log('\n[3/3] Rewriting event sessions to canonical presentation...');
    const docs = await presentations.find({ isActive: true }).toArray();
    const nameToId = new Map<string, ObjectId>(docs.map(d => [d.name as string, d._id]));

    const allEvents = await events.find({}).toArray();
    let sessionsRewritten = 0;
    let eventsTouched = 0;
    const unmapped = new Set<string>();

    for (const event of allEvents) {
      const sessions = event.sessions;
      if (!Array.isArray(sessions) || sessions.length === 0) continue;

      let changed = false;
      const updated = sessions.map((s: { presentation?: { _id?: ObjectId; name?: string } }) => {
        const currentName = s.presentation?.name;
        if (!currentName) return s;

        const canonical = CANONICAL[currentName];
        if (!canonical) {
          unmapped.add(currentName);
          return s;
        }

        const canonicalId = nameToId.get(canonical);
        if (!canonicalId) {
          unmapped.add(`${currentName} -> ${canonical} (missing presentations row)`);
          return s;
        }

        const currentId = s.presentation?._id?.toString();
        const nameMatches = currentName === canonical;
        const idMatches = currentId === canonicalId.toString();
        if (nameMatches && idMatches) return s;

        changed = true;
        sessionsRewritten++;
        return {
          ...s,
          presentation: { _id: canonicalId, name: canonical },
        };
      });

      if (changed) {
        await events.updateOne({ _id: event._id }, { $set: { sessions: updated } });
        eventsTouched++;
      }
    }

    console.log(`  events updated:     ${eventsTouched}`);
    console.log(`  sessions rewritten: ${sessionsRewritten}`);
    if (unmapped.size > 0) {
      console.log('  WARN unmapped names:');
      for (const n of unmapped) console.log(`    - ${n}`);
    }

    console.log('\nDone.');
  } finally {
    await client.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
