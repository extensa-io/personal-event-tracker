/**
 * Merges attendee documents that share an email address.
 *
 * A shared email is treated as a stronger identity signal than name similarity,
 * so any two attendee docs with an address in common (case-insensitively) are
 * the same person. Groups are built with union-find, so a chain
 * (A shares with B, B shares with C) collapses into one survivor.
 *
 * Per group:
 *   - survivor is the oldest _id (stable, and most likely the earliest reference)
 *   - emails   union, de-duped case-insensitively, survivor's order first
 *   - name     most diacritics wins, then longest; internal whitespace collapsed
 *   - company / jobTitle: first non-empty value, survivor preferred
 *
 * Then references are repointed:
 *   - events.eventAttendees[].attendeeId   (ObjectId) — de-duped per event,
 *     keeping the strongest engagement, since both docs may be on one event
 *   - events.possibleMatches[].attendeeId  (string)
 *   - events.rejectedMatches[].attendeeId  (string)
 *
 * `planAttendees` is NOT rewritten directly: recalculatePlanAttendees derives it
 * from events plus attendee docs, so affected plans are recalculated instead.
 * Review/insight entries store emails rather than ids, and the email union
 * preserves every address, so they need no repointing.
 *
 * Usage:
 *   npm run merge-attendees            # dry run, writes nothing (default)
 *   npm run merge-attendees -- --apply # perform the merge
 */

import { config } from 'dotenv';
import { ObjectId } from 'mongodb';

// Loaded before the first getDb() call, not before import — getDb reads
// MONGODB_URI lazily when it connects, so a static import is safe here.
config({ path: '.env.local' });

import { getDb } from '@/lib/db';
import { recalculatePlanAttendees } from '@/lib/plans';

const apply = process.argv.includes('--apply');

import type { IAttendee } from '@/server/models/attendee';
import type { IEvent, IEventAttendee } from '@/server/models/event';
import type { IEnablementPlan } from '@/server/models/enablementPlan';

const ENGAGEMENT_RANK: Record<IEventAttendee['engagement'], number> = {
  premium: 4,
  meaningful: 3,
  low: 2,
  registered: 1,
};

const norm = (email: string) => email.trim().toLowerCase();

/** Count of characters that lose a diacritic under NFD normalisation. */
function diacritics(name: string): number {
  return name.normalize('NFD').length - name.normalize('NFC').length;
}

/** Richer of two names: more accents first, then longer, then existing. */
function betterName(a: string, b: string): string {
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
  const [x, y] = [clean(a), clean(b)];
  if (!x) return y;
  if (!y) return x;
  const dx = diacritics(x);
  const dy = diacritics(y);
  if (dx !== dy) return dx > dy ? x : y;
  if (x.length !== y.length) return x.length > y.length ? x : y;
  return x;
}

/** Union-find over attendee ids. */
class DisjointSet {
  private parent = new Map<string, string>();

  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = this.parent.get(x)!;
    if (root !== x) {
      root = this.find(root);
      this.parent.set(x, root);
    }
    return root;
  }

  union(a: string, b: string) {
    const [ra, rb] = [this.find(a), this.find(b)];
    if (ra !== rb) this.parent.set(rb, ra);
  }
}

/**
 * Read-only. Rows in `eventAttendees` that repeat the SAME attendeeId predate
 * this merge (most likely a re-import that appended instead of upserting). They
 * inflate any count derived from the array length, but fixing them is a separate
 * decision, so this only reports.
 */
async function reportPreExistingDuplicates(db: Awaited<ReturnType<typeof getDb>>) {
  const events = await db
    .collection<IEvent>('events')
    .find({ eventAttendees: { $exists: true } })
    .toArray();

  const offenders = events
    .map((e) => {
      const rows = e.eventAttendees!.length;
      const distinct = new Set(e.eventAttendees!.map((ea) => ea.attendeeId.toString())).size;
      return { name: e.name, rows, distinct, dupes: rows - distinct };
    })
    .filter((e) => e.dupes > 0)
    .sort((a, b) => b.dupes - a.dupes);

  if (offenders.length === 0) return;

  const total = offenders.reduce((n, o) => n + o.dupes, 0);
  console.log(
    `\nPRE-EXISTING duplicate eventAttendees rows (NOT touched by this script): ` +
      `${total} rows across ${offenders.length} events`
  );
  for (const o of offenders) {
    console.log(`  ${o.name}: ${o.rows} rows, ${o.distinct} distinct (+${o.dupes})`);
  }
}

async function main() {
  const db = await getDb();
  console.log(`${apply ? 'APPLY' : 'DRY RUN'} — merging duplicate attendees\n`);

  const attendees = await db.collection<IAttendee>('attendees').find({}).toArray();
  console.log(`${attendees.length} attendee documents`);

  // Group every attendee that shares a normalised email with another.
  const dsu = new DisjointSet();
  const seenBy = new Map<string, string>();
  for (const a of attendees) {
    const id = a._id!.toString();
    dsu.find(id);
    for (const email of a.emails ?? []) {
      const key = norm(email);
      if (!key) continue;
      const owner = seenBy.get(key);
      if (owner) dsu.union(owner, id);
      else seenBy.set(key, id);
    }
  }

  const byId = new Map(attendees.map((a) => [a._id!.toString(), a]));
  const groups = new Map<string, string[]>();
  for (const a of attendees) {
    const id = a._id!.toString();
    const root = dsu.find(id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(id);
  }

  const dupGroups = [...groups.values()].filter((g) => g.length > 1);
  if (dupGroups.length === 0) {
    console.log('No duplicates found. Nothing to do.');
    return;
  }

  const totalDocs = dupGroups.reduce((n, g) => n + g.length, 0);
  console.log(
    `${dupGroups.length} groups covering ${totalDocs} documents ` +
      `(${totalDocs - dupGroups.length} will be removed)\n`
  );

  /** loser id -> survivor id */
  const remap = new Map<string, string>();

  for (const group of dupGroups) {
    // Oldest ObjectId survives; ObjectId hex sorts by creation time.
    const ids = [...group].sort();
    const survivorId = ids[0];
    const losers = ids.slice(1);
    const survivor = byId.get(survivorId)!;

    let name = survivor.name ?? '';
    let company = survivor.company ?? '';
    let jobTitle = survivor.jobTitle ?? '';
    const emails: string[] = [];
    const seen = new Set<string>();

    for (const id of ids) {
      const doc = byId.get(id)!;
      for (const email of doc.emails ?? []) {
        const key = norm(email);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        // Stored lowercase: the unique index on `emails` is case-sensitive, so a
        // case variant would slip past it and recreate the duplicate it prevents.
        emails.push(key);
      }
      if (id === survivorId) continue;
      name = betterName(name, doc.name ?? '');
      if (!company) company = doc.company ?? '';
      if (!jobTitle) jobTitle = doc.jobTitle ?? '';
    }

    for (const id of losers) remap.set(id, survivorId);

    const dropped = losers.map((id) => byId.get(id)!.name).join(' | ');
    console.log(`${name}`);
    console.log(`  keep    ${survivorId}  emails: ${emails.join(', ')}`);
    console.log(`  drop    ${losers.join(', ')}  (${dropped})`);
    if (company || jobTitle) console.log(`  company="${company}" jobTitle="${jobTitle}"`);

    if (apply) {
      await db.collection<IAttendee>('attendees').updateOne(
        { _id: new ObjectId(survivorId) },
        { $set: { name, emails, company, jobTitle } }
      );
      await db.collection<IAttendee>('attendees').deleteMany({
        _id: { $in: losers.map((id) => new ObjectId(id)) },
      });
    }
  }

  // ── Repoint events ─────────────────────────────────────────────────────────
  const events = await db.collection<IEvent>('events').find({}).toArray();
  const touchedEventIds: string[] = [];

  for (const event of events) {
    const set: Record<string, unknown> = {};

    if (event.eventAttendees?.length) {
      // Remapping two distinct ids onto one survivor can collide inside a single
      // event; those rows are collapsed, keeping the strongest engagement.
      //
      // Rows that were ALREADY duplicated under the same id before the merge are
      // a separate pre-existing data bug (see reportPreExistingDuplicates) and
      // are deliberately preserved here, so this script's diff stays limited to
      // what the merge itself causes.
      const rows: { id: string; original: string; engagement: IEventAttendee['engagement'] }[] =
        event.eventAttendees.map((ea) => {
          const original = ea.attendeeId.toString();
          return { id: remap.get(original) ?? original, original, engagement: ea.engagement };
        });

      const collapsed: typeof rows = [];
      let merged = 0;
      for (const row of rows) {
        // Only a row arriving from a *different* original id may be collapsed.
        const hit = collapsed.find((c) => c.id === row.id && c.original !== row.original);
        if (!hit) {
          collapsed.push(row);
          continue;
        }
        merged++;
        if (ENGAGEMENT_RANK[row.engagement] > ENGAGEMENT_RANK[hit.engagement]) {
          hit.engagement = row.engagement;
        }
      }

      const repointed = rows.some((r) => r.id !== r.original);
      if (repointed || merged > 0) {
        set.eventAttendees = collapsed.map((r) => ({
          attendeeId: new ObjectId(r.id),
          engagement: r.engagement,
        }));
        console.log(
          `  event ${event.name}: ${event.eventAttendees.length} -> ${collapsed.length} rows ` +
            `(${merged} collapsed by merge)`
        );
      }
    }

    if (event.possibleMatches?.length) {
      const next = event.possibleMatches.map((m) => ({
        ...m,
        attendeeId: remap.get(m.attendeeId) ?? m.attendeeId,
      }));
      if (next.some((m, i) => m.attendeeId !== event.possibleMatches![i].attendeeId)) {
        set.possibleMatches = next;
      }
    }

    if (event.rejectedMatches?.length) {
      const next = event.rejectedMatches.map((m) => ({
        ...m,
        attendeeId: remap.get(m.attendeeId) ?? m.attendeeId,
      }));
      if (next.some((m, i) => m.attendeeId !== event.rejectedMatches![i].attendeeId)) {
        set.rejectedMatches = next;
      }
    }

    if (Object.keys(set).length === 0) continue;
    touchedEventIds.push(event._id!.toString());
    if (apply) {
      await db.collection<IEvent>('events').updateOne({ _id: event._id }, { $set: set });
    }
  }

  console.log(`\n${touchedEventIds.length} events need repointing`);

  // ── Recalculate affected plans ─────────────────────────────────────────────
  const eventObjectIds = touchedEventIds.map((id) => new ObjectId(id));
  const plans = eventObjectIds.length
    ? await db
        .collection<IEnablementPlan>('enablementPlans')
        .find({ eventIds: { $in: eventObjectIds } })
        .toArray()
    : [];

  console.log(`${plans.length} plans need recalculation`);
  for (const plan of plans) {
    console.log(`  ${plan.name}`);
    if (apply) await recalculatePlanAttendees(plan._id!.toString());
  }

  await reportPreExistingDuplicates(db);

  console.log(
    apply ? '\nDone.' : '\nDry run complete. Nothing written. Re-run with --apply.'
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
