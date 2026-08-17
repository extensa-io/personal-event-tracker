/**
 * One-time presenter data corrections:
 *
 *  1. Reassign the two placeholder sessions (Medellín + Bogotá DevDay 2026,
 *     "Understanding Agent Memory") from Lauren Schaefer to Javier Camacho.
 *  2. Set Lauren Schaefer's default role to Developer Advocate. The seed script
 *     had derived 'Solution Architect' from those placeholder sessions.
 *  3. Rename the role 'Solution Architect' -> 'Solutions Architect' everywhere
 *     (presenters.role and events.sessions[].presenter.role) to match the
 *     corrected PresenterRole enum spelling.
 *
 * Step 3 must run against a deploy that already has the new enum spelling, or
 * the API will reject the stored role as invalid.
 *
 * Idempotent: safe to run more than once.
 *
 * Usage: npx tsx src/scripts/fixPresenterData.ts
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

const OLD_ROLE = 'Solution Architect';
const NEW_ROLE = 'Solutions Architect';

const FROM_PRESENTER = 'Lauren Schaefer';
const TO_PRESENTER = 'Javier Camacho';
const PLACEHOLDER_PRESENTATION = 'Understanding Agent Memory';
const PLACEHOLDER_EVENTS = ['Medellín DevDay 2026', 'Bogotá DevDay 2026'];

type SessionPresenter = { _id?: ObjectId; name?: string; role?: string };

async function main() {
  const client = new MongoClient(uri!);
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const presenters = db.collection('presenters');
    const events = db.collection('events');

    console.log('\n[1/3] Reassigning placeholder sessions...');
    const target = await presenters.findOne({ name: TO_PRESENTER, isActive: true });
    if (!target) {
      throw new Error(`Presenter "${TO_PRESENTER}" not found; run add-presenter first`);
    }

    let reassigned = 0;
    for (const eventName of PLACEHOLDER_EVENTS) {
      const event = await events.findOne({ name: eventName });
      if (!event) {
        console.log(`  warn  event not found: "${eventName}"`);
        continue;
      }

      const sessions = (event.sessions || []) as { presenter?: SessionPresenter; presentation?: { name?: string } }[];
      let changed = false;
      const updated = sessions.map(s => {
        const isPlaceholder =
          s.presenter?.name === FROM_PRESENTER &&
          s.presentation?.name === PLACEHOLDER_PRESENTATION;
        if (!isPlaceholder) return s;
        changed = true;
        reassigned++;
        return {
          ...s,
          presenter: { _id: target._id, name: TO_PRESENTER, role: target.role as string },
        };
      });

      if (changed) {
        await events.updateOne({ _id: event._id }, { $set: { sessions: updated } });
        console.log(`  ok    "${eventName}": ${FROM_PRESENTER} -> ${TO_PRESENTER}`);
      } else {
        console.log(`  skip  "${eventName}": no placeholder session by ${FROM_PRESENTER}`);
      }
    }
    console.log(`  sessions reassigned: ${reassigned}`);

    console.log('\n[2/3] Fixing Lauren Schaefer default role...');
    const laurenResult = await presenters.updateOne(
      { name: FROM_PRESENTER },
      { $set: { role: 'Developer Advocate' } }
    );
    console.log(
      laurenResult.matchedCount === 0
        ? `  warn  presenter "${FROM_PRESENTER}" not found`
        : `  ok    ${FROM_PRESENTER} -> Developer Advocate (modified: ${laurenResult.modifiedCount})`
    );

    console.log(`\n[3/3] Renaming role "${OLD_ROLE}" -> "${NEW_ROLE}"...`);
    const presentersRenamed = await presenters.updateMany(
      { role: OLD_ROLE },
      { $set: { role: NEW_ROLE } }
    );
    console.log(`  presenters updated: ${presentersRenamed.modifiedCount}`);

    // Positional-filtered update so only the matching sessions are touched.
    const sessionsRenamed = await events.updateMany(
      { 'sessions.presenter.role': OLD_ROLE },
      { $set: { 'sessions.$[s].presenter.role': NEW_ROLE } },
      { arrayFilters: [{ 's.presenter.role': OLD_ROLE }] }
    );
    console.log(`  events updated:     ${sessionsRenamed.modifiedCount}`);

    const leftover = await events.countDocuments({ 'sessions.presenter.role': OLD_ROLE });
    const leftoverPresenters = await presenters.countDocuments({ role: OLD_ROLE });
    console.log(`  remaining "${OLD_ROLE}": ${leftover} event(s), ${leftoverPresenters} presenter(s)`);

    console.log('\nDone.');
  } finally {
    await client.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
