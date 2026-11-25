/**
 * Shared badge-sync logic.
 *
 * Called by:
 *   - POST /api/events/:id/refresh-badges   (manual button)
 *   - PUT  /api/events/:id/sessions/:sid    (auto on session change)
 *   - createEvent / updateEvent actions     (auto on save)
 */

import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent, IEventAttendee, IPossibleMatch, IUnlinkedEarner } from '@/server/models/event';
import { IAttendee } from '@/server/models/attendee';
import { findEventById, updateEvent } from '@/server/repositories/eventRepository';
import { getBadgeStatsByUrls } from '@/server/repositories/skillsRepository';
import {
  recalculateEngagementFromBadges,
  countBadgesFromAttendees,
  countAttendeesWithBadges,
  upsertAttendee,
  isMongoDBEmail,
  attachEmailsToAttendee,
} from '@/server/repositories/attendeeRepository';
import { recalculatePlansForEvent } from '@/lib/plans';
import { normalizeEmail, findMatch } from '@/lib/fuzzyMatch';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';

export interface BadgeSyncResult {
  totalBadges: number;
  badgedUsersCount: number;
  badgedAttendees: number;
  badgesByAttendees: number;
  possibleMatchCount: number;
  unlinkedEarnerCount: number;
}

/**
 * Run the full badge-sync pipeline for an event:
 *  1. Fetch latest badge stats from skills DB
 *  2. Update session badge names + totalEarned
 *  3. Recalculate engagement tiers (in-person AND virtual)
 *  4. Run fuzzy matching for unmatched badge earners
 *  5. Persist all changes to the event document
 *  6. Cascade to plans
 */
export async function syncEventBadges(eventId: string): Promise<BadgeSyncResult | null> {
  const event = await findEventById(eventId);
  if (!event) return null;

  // ── 1. Collect badge links ──────────────────────────────────────────────────
  const badgeLinks: { name: string; link: string }[] = [];
  for (const session of event.sessions || []) {
    for (const badge of session.badges || []) {
      if (badge.link) badgeLinks.push({ name: badge.name, link: badge.link });
    }
  }

  if (badgeLinks.length === 0) return null;

  let updatedBadges: { link: string; name: string; totalEarned: number }[];
  let badgedUsers: { name: string; emails: string[]; badges: string[] }[];
  try {
    const result = await getBadgeStatsByUrls(badgeLinks);
    updatedBadges = result.badges;
    // Drop MongoDB staff (presenters earning a badge at their own session) the
    // same way attendee imports do via upsertAttendees. Without this they count
    // as badge earners and, having no attendee record, surface as bogus
    // `unlinkedEarners` — i.e. as external people who used the shared link.
    // An earner is only excluded when EVERY address is a mongodb.com one, so a
    // genuine attendee who also happens to have a MongoDB alias is kept.
    badgedUsers = result.badgedUsers.filter(
      bu => !bu.emails?.length || !bu.emails.every(isMongoDBEmail)
    );
    const excluded = result.badgedUsers.length - badgedUsers.length;
    if (excluded > 0) {
      console.log(`[badgeSync] Excluded ${excluded} MongoDB-staff badge earner(s)`);
    }
  } catch (err) {
    console.warn('[badgeSync] Skills DB unavailable, skipping badge sync:', (err as Error).message);
    return null;
  }

  // ── 2. Update sessions with new badge stats ─────────────────────────────────
  const badgeLookup = new Map(updatedBadges.map(b => [b.link, { totalEarned: b.totalEarned, name: b.name }]));
  const updatedSessions = event.sessions.map(session => ({
    ...session,
    badges: (session.badges || []).map(badge => {
      const updated = badge.link ? badgeLookup.get(badge.link) : undefined;
      return { ...badge, ...(updated ? { name: updated.name, totalEarned: updated.totalEarned } : {}) };
    }),
  }));

  // Derived from the filtered earner list rather than the skills platform's
  // totalEarned aggregate, so MongoDB staff badges (a presenter earning at their
  // own session) are excluded here too. This keeps the invariant
  //   totalBadges === badgesByAttendees + badges earned by outside earners
  // which the aggregate broke by counting staff.
  //
  // Session-level `badge.totalEarned` deliberately still carries the platform's
  // raw count — that is the unfiltered source-of-truth figure for the link
  // itself, so the two can differ by the number of staff badges.
  const totalBadges = badgedUsers.reduce((sum, bu) => sum + (bu.badges?.length ?? 0), 0);

  // ── 2b. No roster? Materialize badge earners as attendees ──────────────────
  // A roster import later will fully replace event.eventAttendees (see import-attendees route),
  // so these synthetic entries are non-sticky.
  // `total` no longer needs a flag here — resolveAttendeeTotal derives it from
  // the resulting roster either way.
  const materializingBadgeOnlyAttendees = !event.attendeeListImported && !event.eventAttendees?.length && badgedUsers.length > 0;
  if (materializingBadgeOnlyAttendees) {
    const synthetic: IEventAttendee[] = [];
    for (const bu of badgedUsers) {
      const email = bu.emails.find(e => !isMongoDBEmail(e));
      if (!email) continue;
      const attendeeId = await upsertAttendee({
        name: bu.name,
        email,
        company: '',
        jobTitle: '',
      });
      synthetic.push({ attendeeId, engagement: 'premium' });
    }
    if (synthetic.length > 0) {
      event.eventAttendees = synthetic;
    }
  }

  // ── 3. Fuzzy matching for unmatched badge earners ──────────────────────────
  // Runs BEFORE the engagement recalc: auto-merges (≥85% name match) add the
  // earner's email to the attendee doc here, so the recalc below — which
  // re-reads the attendee docs — promotes them to premium on the SAME sync
  // rather than leaving them stale until the next one.
  const { possibleMatches, unlinkedEarners } = await runFuzzyMatch(event, badgedUsers);

  // ── 4. Recalculate engagement tiers (now reflecting any auto-merged emails) ─
  let updatedEventAttendees = event.eventAttendees;

  if (event.eventAttendees?.length) {
    if (!event.zoomStats) {
      // In-person: badge ownership determines premium
      updatedEventAttendees = await recalculateEngagementFromBadges(
        event.eventAttendees,
        badgedUsers,
        event.badgeEarnerAssignments ?? []
      );
    } else {
      // Virtual: promote badge earners to premium, keep others at their Zoom tier
      updatedEventAttendees = await promoteBadgeEarnersToPremium(
        event.eventAttendees,
        badgedUsers,
        event.badgeEarnerAssignments ?? []
      );
    }
  }

  // Count attendees by email-intersection with badge earners, not by engagement
  // tier — virtual events can have Zoom-premium attendees who never earned a badge.
  const badgedAttendees = updatedEventAttendees?.length
    ? await countAttendeesWithBadges(updatedEventAttendees, badgedUsers, event.badgeEarnerAssignments ?? [])
    : 0;

  const badgesByAttendees = await countBadgesFromAttendees(
    event.eventAttendees ?? [],
    badgedUsers,
    event.badgeEarnerAssignments ?? []
  );

  // Recomputed on every sync from the one shared rule, so `total` cannot drift
  // apart from the attendee list again. Uses the post-recalc tiers, which is
  // what makes badge-promoted virtual attendees count.
  const total = resolveAttendeeTotal({
    virtual: !!event.location?.virtual,
    hasZoomStats: !!event.zoomStats,
    eventAttendees: updatedEventAttendees,
    badgedAttendees,
    currentTotal: event.report?.attendees?.total,
    totalIsManual: event.report?.attendees?.totalIsManual,
  });

  // ── 5. Persist ─────────────────────────────────────────────────────────────
  await updateEvent(eventId, {
    sessions: updatedSessions,
    badgedUsers,
    ...(updatedEventAttendees !== event.eventAttendees ? { eventAttendees: updatedEventAttendees } : {}),
    ...(materializingBadgeOnlyAttendees ? { attendeeListImported: false } : {}),
    possibleMatches,
    unlinkedEarners,
    report: {
      ...event.report,
      attendees: {
        ...event.report?.attendees,
        total,
        badgedAttendees,
        totalBadges,
        badgesByAttendees,
      },
    },
  } as never);

  // ── 6. Cascade to plans ────────────────────────────────────────────────────
  await recalculatePlansForEvent(eventId);

  return {
    totalBadges,
    badgedUsersCount: badgedUsers.length,
    badgedAttendees,
    badgesByAttendees,
    possibleMatchCount: possibleMatches.length,
    unlinkedEarnerCount: unlinkedEarners.length,
  };
}

// ─── Engagement helpers ───────────────────────────────────────────────────────

/**
 * For virtual events: promote any attendee who earned a badge to premium.
 * Attendees without a badge keep their existing Zoom-derived tier.
 */
async function promoteBadgeEarnersToPremium(
  eventAttendees: IEvent['eventAttendees'] & {},
  badgedUsers: { emails: string[] }[],
  assignments: { emails: string[]; attendeeId: string | null }[] = []
): Promise<IEvent['eventAttendees'] & {}> {
  const db = await getDb();
  const ids = eventAttendees.map(a => new ObjectId(a.attendeeId));
  const docs = await db.collection<IAttendee>('attendees').find({ _id: { $in: ids } }).toArray();
  const attendeeIdByEmail = new Map<string, string>();
  for (const attendee of docs) {
    for (const email of attendee.emails) attendeeIdByEmail.set(email.toLowerCase(), attendee._id!.toString());
  }
  const eventIds = new Set(eventAttendees.map(row => row.attendeeId.toString()));
  const assignmentByIdentity = new Map(assignments.map(a => [a.emails.map(e => e.toLowerCase().trim()).sort().join('|'), a.attendeeId]));
  const earnedIds = new Set<string>();
  for (const user of badgedUsers) {
    const key = user.emails.map(email => email.toLowerCase().trim()).sort().join('|');
    const assignedId = assignmentByIdentity.get(key);
    if (assignmentByIdentity.has(key)) {
      if (assignedId && eventIds.has(assignedId)) earnedIds.add(assignedId);
      continue;
    }
    for (const email of user.emails) {
      const attendeeId = attendeeIdByEmail.get(email.toLowerCase());
      if (attendeeId) earnedIds.add(attendeeId);
    }
  }

  return eventAttendees.map(ea => earnedIds.has(ea.attendeeId.toString())
    ? { ...ea, engagement: 'premium' as const }
    : ea
  );
}

// ─── Fuzzy match pipeline ─────────────────────────────────────────────────────

async function runFuzzyMatch(
  event: IEvent,
  badgedUsers: { name: string; emails: string[]; badges: string[] }[],
): Promise<{ possibleMatches: IPossibleMatch[]; unlinkedEarners: IUnlinkedEarner[] }> {
  const possibleMatches: IPossibleMatch[] = [];
  const unlinkedEarners: IUnlinkedEarner[] = [];

  if (!event.eventAttendees?.length) {
    // No attendee list — all badge earners are unlinked
    for (const bu of badgedUsers) {
      unlinkedEarners.push({ name: bu.name, emails: bu.emails, badges: bu.badges });
    }
    return { possibleMatches, unlinkedEarners };
  }

  const db = await getDb();
  const ids = event.eventAttendees.map(a => new ObjectId(a.attendeeId));
  const attendeeDocs = await db.collection<IAttendee>('attendees').find({ _id: { $in: ids } }).toArray();

  // (earner email → attendee) pairs the user has explicitly rejected. A rejected
  // pair is never auto-merged or re-suggested; the earner falls through to the
  // unlinked list instead.
  const rejectedKeys = new Set(
    (event.rejectedMatches || []).map(r => `${r.attendeeId}|${r.earnerEmail.toLowerCase()}`)
  );
  const isRejected = (attendeeId: string, emails: string[]) =>
    emails.some(e => rejectedKeys.has(`${attendeeId}|${e.toLowerCase()}`));

  // Build lookup maps for matching
  const attendeeIdByExactEmail = new Map<string, string>();
  const attendeeIdByNormalizedEmail = new Map<string, string>();
  const attendeeNameById = new Map<string, string>();

  for (const a of attendeeDocs) {
    const aid = a._id!.toString();
    attendeeNameById.set(aid, a.name);
    for (const email of a.emails) {
      attendeeIdByExactEmail.set(email.toLowerCase(), aid);
      attendeeIdByNormalizedEmail.set(normalizeEmail(email), aid);
    }
  }

  for (const bu of badgedUsers) {
    // Step 0: exact email match — already handled by existing badge sync logic
    const exactMatch = bu.emails.some(e => attendeeIdByExactEmail.has(e.toLowerCase()));
    if (exactMatch) continue; // already linked, skip fuzzy

    const result = findMatch(bu.emails, bu.name, attendeeIdByNormalizedEmail, attendeeNameById);

    // User said "not the same person" for this pair — don't merge or re-suggest.
    if (result.attendeeId && isRejected(result.attendeeId, bu.emails)) {
      unlinkedEarners.push({ name: bu.name, emails: bu.emails, badges: bu.badges });
      continue;
    }

    if (result.confidence === 'auto' && result.attendeeId) {
      // Auto-merge: add earner's email to the attendee's emails array. Any
      // address already owned by a different attendee is skipped rather than
      // duplicated — see attachEmailsToAttendee.
      const { conflicts } = await attachEmailsToAttendee(result.attendeeId, bu.emails);
      if (conflicts.length > 0) {
        console.warn(
          `[badgeSync] ${bu.name}: ${conflicts.length} email(s) already held by another attendee ` +
          `(${conflicts.map(c => `${c.email} -> ${c.ownedBy}`).join(', ')}). ` +
          `Run merge-attendees to consolidate.`
        );
      }
      // Update lookup so downstream code can find this person
      for (const email of bu.emails) {
        attendeeIdByExactEmail.set(email.toLowerCase(), result.attendeeId);
        attendeeIdByNormalizedEmail.set(normalizeEmail(email), result.attendeeId);
      }
    } else if (result.confidence === 'possible' && result.attendeeId) {
      const attendee = attendeeDocs.find(a => a._id!.toString() === result.attendeeId);
      possibleMatches.push({
        badgedUserName: bu.name,
        badgedUserEmails: bu.emails,
        badges: bu.badges,
        attendeeId: result.attendeeId,
        attendeeName: attendee?.name ?? '',
        attendeeEmail: attendee?.emails[0] ?? '',
        confidence: result.score,
      });
    } else {
      unlinkedEarners.push({ name: bu.name, emails: bu.emails, badges: bu.badges });
    }
  }

  return { possibleMatches, unlinkedEarners };
}
