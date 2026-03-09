/**
 * hydrateGalicia.ts
 *
 * Cross-references galicia1.csv attendee names with:
 *   1. The event's own badgedUsers list (email + badge data)
 *   2. The attendees collection via the enablement plan's planAttendees
 *   3. Other events in the plan (to find emails by name match)
 *
 * Outputs an enriched CSV ready for import-attendees, plus a summary.
 */

import { config } from 'dotenv';
import { MongoClient, ObjectId } from 'mongodb';
import * as fs from 'fs';
import * as path from 'path';

config({ path: '.env.local' });

const EVENT_ID = '69aa0869b1cfc822233b1593';
const PLAN_ID = '69aa08863892a5e3ecf20795';
const CSV_PATH = path.join(process.cwd(), 'assets', 'galicia1.csv');

// ── CSV helpers ────────────────────────────────────────────────────────────────

function parseCSV(content: string): string[] {
  const lines = content.trim().split('\n').slice(1); // skip header
  const seen = new Set<string>();
  const names: string[] = [];
  for (const line of lines) {
    // Handle quoted fields: "Last, First"
    const match = line.match(/^"([^"]+)"|^([^,]+)/);
    if (!match) continue;
    const raw = (match[1] ?? match[2]).trim();
    // Normalise "Last, First" → "First Last"
    const name = raw.includes(',')
      ? raw.split(',').map(s => s.trim()).reverse().join(' ')
      : raw;
    if (!seen.has(name) && name) { seen.add(name); names.push(name); }
  }
  return names;
}

// ── Name-matching helpers ──────────────────────────────────────────────────────

function normalise(s: string) {
  return s
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // strip accents
    .replace(/[^a-z\s]/g, '')
    .trim();
}

function tokens(s: string) { return new Set(normalise(s).split(/\s+/).filter(Boolean)); }

/** Score how well two names match (0 = no match, higher = better) */
function nameScore(csvName: string, dbName: string): number {
  const a = tokens(csvName);
  const b = tokens(dbName);
  const intersection = [...a].filter(t => b.has(t)).length;
  const union = new Set([...a, ...b]).size;
  if (union === 0) return 0;
  const jaccard = intersection / union;
  // Require at least 2 tokens in common OR exact normalised match
  if (intersection < 2 && normalise(csvName) !== normalise(dbName)) return 0;
  return jaccard;
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db('personal_event_tracker');

  // 1. Parse CSV – unique names only
  const csvContent = fs.readFileSync(CSV_PATH, 'utf-8');
  const csvNames = parseCSV(csvContent);
  console.log(`\nCSV attendees (unique, deduplicated): ${csvNames.length}`);

  // 2. Load the target event
  const event = await db.collection('events').findOne({ _id: new ObjectId(EVENT_ID) }) as any;
  if (!event) { console.error('Event not found'); process.exit(1); }
  console.log(`\nEvent: ${event.name} (${event.period?.date})`);
  console.log(`  Existing eventAttendees: ${(event.eventAttendees || []).length}`);

  const badgedUsers: { name: string; email: string; badges: string[] }[] = event.badgedUsers || [];
  console.log(`  Badged users in event  : ${badgedUsers.length}`);

  // 3. Load the enablement plan
  const plan = await db.collection('enablementPlans').findOne({ _id: new ObjectId(PLAN_ID) }) as any;
  if (!plan) { console.error('Plan not found'); process.exit(1); }
  console.log(`\nPlan: ${plan.name}`);

  const planAttendees: { attendeeId: any; name: string; emails: string[]; company: string; jobTitle: string; badges: string[] }[] =
    plan.planAttendees || [];
  console.log(`  Plan attendees: ${planAttendees.length}`);

  // 4. Load all events in the plan → collect attendee records by ObjectId
  const planEvents = await db.collection('events')
    .find({ _id: { $in: plan.eventIds || [] } })
    .toArray() as any[];

  // Build a map: attendeeId → IAttendee from the attendees collection
  const allAttendeeIds = new Set<string>();
  for (const e of planEvents) {
    for (const ea of (e.eventAttendees || [])) {
      allAttendeeIds.add(ea.attendeeId.toString());
    }
  }
  // Also include planAttendees
  for (const pa of planAttendees) {
    allAttendeeIds.add(pa.attendeeId?.toString?.() ?? '');
  }

  const attendeeDocs = await db.collection('attendees')
    .find({ _id: { $in: [...allAttendeeIds].filter(Boolean).map(id => new ObjectId(id)) } })
    .toArray() as any[];

  const attendeeById = new Map(attendeeDocs.map(a => [a._id.toString(), a]));
  console.log(`  Attendee docs loaded: ${attendeeDocs.length}`);

  // 5. Build lookup: email → attendee doc (for badge cross-ref)
  const attendeeByEmail = new Map<string, any>();
  for (const a of attendeeDocs) {
    for (const email of (a.emails || [])) {
      attendeeByEmail.set(email.toLowerCase(), a);
    }
  }

  // badgedUsers email → badges
  const badgesByEmail = new Map<string, string[]>();
  for (const u of badgedUsers) {
    if (u.email) badgesByEmail.set(u.email.toLowerCase(), u.badges || []);
  }

  // 6. For each CSV name, try to find a match
  type MatchResult = {
    csvName: string;
    matched: boolean;
    matchedName?: string;
    email?: string;
    company?: string;
    jobTitle?: string;
    badges: string[];
    source: string;
    score: number;
  };

  const results: MatchResult[] = [];

  for (const csvName of csvNames) {
    let best: { score: number; attendee: any; source: string } | null = null;

    // A. Try badgedUsers first (they definitely attended this event)
    for (const u of badgedUsers) {
      const s = nameScore(csvName, u.name);
      if (s > 0 && (!best || s > best.score)) {
        const dbAttendee = u.email ? attendeeByEmail.get(u.email.toLowerCase()) : null;
        best = { score: s, attendee: { ...dbAttendee, name: u.name, email: u.email }, source: 'badgedUsers' };
      }
    }

    // B. Try planAttendees (have enriched data)
    for (const pa of planAttendees) {
      const s = nameScore(csvName, pa.name);
      if (s > 0 && (!best || s > best.score)) {
        const dbAttendee = attendeeById.get(pa.attendeeId?.toString?.() ?? '') ?? {};
        best = { score: s, attendee: { ...dbAttendee, name: pa.name }, source: 'planAttendee' };
      }
    }

    // C. Try full attendees collection as fallback
    if (!best) {
      for (const a of attendeeDocs) {
        const s = nameScore(csvName, a.name);
        if (s > 0 && (!best || s > best.score)) {
          best = { score: s, attendee: a, source: 'attendeeCollection' };
        }
      }
    }

    if (best) {
      const a = best.attendee;
      const email = (a.emails?.[0] || a.email || '').toLowerCase();
      const badges = email ? (badgesByEmail.get(email) || []) : [];
      results.push({
        csvName,
        matched: true,
        matchedName: a.name,
        email,
        company: a.company || '',
        jobTitle: a.jobTitle || '',
        badges,
        source: best.source,
        score: best.score,
      });
    } else {
      results.push({ csvName, matched: false, badges: [], source: 'none', score: 0 });
    }
  }

  // 7. Print summary
  const matched = results.filter(r => r.matched);
  const unmatched = results.filter(r => !r.matched);
  const withBadges = matched.filter(r => r.badges.length > 0);
  const withEmail = matched.filter(r => r.email);

  console.log(`\n${'='.repeat(60)}`);
  console.log(`CROSS-REFERENCE SUMMARY`);
  console.log(`${'='.repeat(60)}`);
  console.log(`  CSV unique attendees : ${csvNames.length}`);
  console.log(`  Matched              : ${matched.length}`);
  console.log(`    With email         : ${withEmail.length}`);
  console.log(`    With badges        : ${withBadges.length}`);
  console.log(`  Unmatched            : ${unmatched.length}`);

  // Sources breakdown
  const sources: Record<string, number> = {};
  for (const r of matched) sources[r.source] = (sources[r.source] || 0) + 1;
  console.log(`\n  Match sources:`);
  for (const [src, cnt] of Object.entries(sources)) console.log(`    ${src}: ${cnt}`);

  console.log(`\n${'─'.repeat(60)}`);
  console.log(`MATCHED ATTENDEES`);
  console.log(`${'─'.repeat(60)}`);
  for (const r of matched) {
    const badgeStr = r.badges.length ? ` [${r.badges.join(', ')}]` : '';
    const emailStr = r.email ? ` <${r.email}>` : ' <no email>';
    const delta = r.csvName !== r.matchedName ? ` → "${r.matchedName}"` : '';
    console.log(`  ✓ ${r.csvName}${delta}${emailStr} (${r.company || 'no company'})${badgeStr}  [${r.source}, score=${r.score.toFixed(2)}]`);
  }

  if (unmatched.length > 0) {
    console.log(`\n${'─'.repeat(60)}`);
    console.log(`UNMATCHED – need manual lookup`);
    console.log(`${'─'.repeat(60)}`);
    for (const r of unmatched) console.log(`  ✗ ${r.csvName}`);
  }

  // 8. Write enriched CSV output
  const outPath = path.join(process.cwd(), 'assets', 'galicia1_enriched.csv');
  const header = 'name,email,company,jobTitle,badges,matchSource,matchScore,csvName';
  const rows = results.map(r =>
    [
      r.matchedName ?? r.csvName,
      r.email ?? '',
      r.company ?? '',
      r.jobTitle ?? '',
      r.badges.join(';'),
      r.source,
      r.score.toFixed(2),
      r.csvName,
    ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')
  );
  fs.writeFileSync(outPath, [header, ...rows].join('\n'), 'utf-8');
  console.log(`\n✓ Enriched CSV written to: ${outPath}`);

  // 9. Also print badge summary for this event
  console.log(`\n${'─'.repeat(60)}`);
  console.log(`BADGES EARNED AT THIS EVENT (from badgedUsers)`);
  console.log(`${'─'.repeat(60)}`);
  const badgeCounts: Record<string, number> = {};
  for (const u of badgedUsers) {
    for (const b of (u.badges || [])) {
      badgeCounts[b] = (badgeCounts[b] || 0) + 1;
    }
  }
  for (const [badge, cnt] of Object.entries(badgeCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${badge}: ${cnt}`);
  }

  await client.close();
}

main().catch(err => { console.error(err); process.exit(1); });
