/**
 * One-time migration: promote presenters from the PresenterName enum to the
 * `presenters` collection, then link existing sessions to it by _id.
 *
 * What it does:
 *  1. Collects every presenter name from the PresenterName enum PLUS every
 *     distinct name already stored on events.sessions[].presenter.name, so
 *     nothing in the data is left out of the catalog.
 *  2. Derives each presenter's default role from the most common role seen on
 *     their existing sessions, falling back to 'Developer Advocate'.
 *  3. Upserts them into `presenters` (isActive: true).
 *  4. Rewrites events.sessions[].presenter -> { _id, name, role }, preserving
 *     each session's own role (the session snapshot wins; only _id is added).
 *
 * Idempotent: safe to run more than once.
 *
 * Usage: npx tsx src/scripts/seedPresenters.ts
 */

import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import { PresenterName, PresenterRole } from '../server/models/enums';
import { DB_NAME } from '@/lib/db';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

const DEFAULT_ROLE = PresenterRole.DeveloperAdvocate as string;
const VALID_ROLES = new Set<string>(Object.values(PresenterRole));

type SessionPresenter = { _id?: ObjectId; name?: string; role?: string };

async function main() {
  const client = new MongoClient(uri!);
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const presenters = db.collection('presenters');
    const events = db.collection('events');

    console.log('\n[1/3] Collecting presenter names...');
    const allEvents = await events.find({}).toArray();

    // name -> role -> count, so we can pick each presenter's dominant role.
    const roleTally = new Map<string, Map<string, number>>();
    for (const event of allEvents) {
      if (!Array.isArray(event.sessions)) continue;
      for (const s of event.sessions as { presenter?: SessionPresenter }[]) {
        const name = s.presenter?.name?.trim();
        if (!name) continue;
        const role = s.presenter?.role?.trim();
        if (!roleTally.has(name)) roleTally.set(name, new Map());
        if (role && VALID_ROLES.has(role)) {
          const tally = roleTally.get(name)!;
          tally.set(role, (tally.get(role) || 0) + 1);
        }
      }
    }

    const names = new Set<string>([
      ...(Object.values(PresenterName) as string[]),
      ...roleTally.keys(),
    ]);
    console.log(`  ${names.size} distinct presenter(s) (${roleTally.size} seen on sessions)`);

    const dominantRole = (name: string): string => {
      const tally = roleTally.get(name);
      if (!tally || tally.size === 0) return DEFAULT_ROLE;
      return [...tally.entries()].sort((a, b) => b[1] - a[1])[0][0];
    };

    console.log('\n[2/3] Upserting presenters...');
    for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
      const role = dominantRole(name);
      const existing = await presenters.findOne({ name });
      if (existing) {
        if (!existing.isActive) {
          await presenters.updateOne({ _id: existing._id }, { $set: { isActive: true } });
          console.log(`  ok    reactivated "${name}"`);
        } else {
          console.log(`  skip  exists "${name}" (${existing.role})`);
        }
        continue;
      }
      await presenters.insertOne({ name, role, isActive: true, createdAt: new Date() });
      console.log(`  ok    inserted "${name}" (${role})`);
    }

    console.log('\n[3/3] Linking event sessions to presenters...');
    const docs = await presenters.find({ isActive: true }).toArray();
    const nameToId = new Map<string, ObjectId>(docs.map(d => [d.name as string, d._id]));

    let sessionsRewritten = 0;
    let eventsTouched = 0;
    const unmapped = new Set<string>();

    for (const event of allEvents) {
      const sessions = event.sessions;
      if (!Array.isArray(sessions) || sessions.length === 0) continue;

      let changed = false;
      const updated = sessions.map((s: { presenter?: SessionPresenter }) => {
        const name = s.presenter?.name?.trim();
        if (!name) return s;

        const id = nameToId.get(name);
        if (!id) {
          unmapped.add(name);
          return s;
        }

        // Keep the session's own role; only backfill the link and a role if missing.
        const role = s.presenter?.role?.trim() || dominantRole(name);
        if (s.presenter?._id?.toString() === id.toString() && s.presenter?.role === role) {
          return s;
        }

        changed = true;
        sessionsRewritten++;
        return { ...s, presenter: { _id: id, name, role } };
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
