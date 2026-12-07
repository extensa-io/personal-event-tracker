/**
 * Shared badge-sync logic.
 *
 * Called by:
 *   - POST /api/events/:id/refresh-badges   (manual button)
 *   - PUT  /api/events/:id/sessions/:sid    (auto on session change)
 *   - createEvent / updateEvent actions     (auto on save)
 */

import { ObjectId } from 'mongodb';
import { IAttendee } from '@/server/models/attendee';
import { getDb } from '@/lib/db';
import { IEvent, IPossibleMatch, IUnlinkedEarner, IBadgeEmailConflict } from '@/server/models/event';
import { findRawEventById as findEventById } from '@/server/repositories/eventRepository';
import { getBadgeStatsByUrls, getEarnedBadgeSources } from '@/server/repositories/skillsRepository';
import { ingestEventHistory } from '@/server/repositories/attendeeHistoryRepository';
import { canonicalAuthorityEnabled, readCanonicalScope, requireCanonicalReady } from '@/lib/attendees/authority';
import { eventHistoryDigest } from '@/lib/attendees/projections';
import {
  recalculateBadgeAttribution,
  isMongoDBEmail,
} from '@/server/repositories/attendeeRepository';
import { recalculatePlansForEvent } from '@/lib/plans';
import { normalizeEmail, findMatch } from '@/lib/fuzzyMatch';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';
import { rebuildBadgeDerivedRoster } from '@/lib/badgeDerivedRoster';
import { reviewEmails, reviewDigest } from '@/lib/attendees/reviewCandidates';
import type { IGlobalIdentityDenial } from '@/server/models/attendeeReview';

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
export async function syncEventBadges(eventId: string, options: { strict?: boolean; beforePersist?: () => Promise<void> } = {}): Promise<BadgeSyncResult | null> {
  const event = await findEventById(eventId);
  if (!event) {
    if (options.strict) throw new Error('Event no longer exists');
    return null;
  }

  // ── 1. Collect badge links ──────────────────────────────────────────────────
  const badgeLinks: { name: string; link: string }[] = [];
  for (const session of event.sessions || []) {
    for (const badge of session.badges || []) {
      if (badge.link) badgeLinks.push({ name: badge.name, link: badge.link });
    }
  }

  if (canonicalAuthorityEnabled()) {
    const sources = await getEarnedBadgeSources(badgeLinks.map(b => b.link));
    // Preserve raw per-session platform counts independently of person/template metrics.
    const { extractCourseSlug } = await import('@/server/repositories/skillsRepository');
    const sessions = event.sessions.map(s => ({ ...s, badges: (s.badges ?? []).map(b => {
      const records = sources.filter(source => extractCourseSlug(source.coursePath) === extractCourseSlug(b.link));
      return { ...b, ...(b.link ? { name: records[0]?.badgeName || b.name, totalEarned: new Set(records.map(source => source.email)).size } : {}) };
    }) })) as IEvent['sessions'];
    await options.beforePersist?.();
    await ingestEventHistory(new ObjectId(eventId), sources, eventHistoryDigest(event), undefined, { sessions });
    await recalculatePlansForEvent(eventId);
    const scope = await readCanonicalScope({ _id: new ObjectId(eventId) });
    requireCanonicalReady(scope.projections);
    const metrics = scope.metrics;
    return { totalBadges: metrics.totalBadges, badgedUsersCount: metrics.uniqueEarners,
      badgedAttendees: metrics.badgedAttendees, badgesByAttendees: metrics.badgesByAttendees,
      possibleMatchCount: event.possibleMatches?.length ?? 0, unlinkedEarnerCount: metrics.unresolvedIdentities };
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
    if (options.strict) throw new Error('Skills provider unavailable; badge refresh failed', { cause: err });
    console.warn('[badgeSync] Skills DB unavailable; badge sync not completed');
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
  const hasImportedRoster = event.attendeeListSource === 'imported' || event.attendeeListImported === true || !!event.zoomStats;
  // Preserve unknown legacy rosters until their source is explicitly confirmed.
  const materializingBadgeOnlyAttendees = !hasImportedRoster && (
    event.attendeeListSource === 'badge-derived' || event.attendeeListSource === 'no-roster' ||
    event.attendeeListImported === false || !event.eventAttendees?.length
  );
  if (materializingBadgeOnlyAttendees) {
    event.eventAttendees = await rebuildBadgeDerivedRoster(badgedUsers, event.badgeEarnerAssignments ?? []);
  }

  // ── 3. Fuzzy matching for unmatched badge earners ──────────────────────────
  // Legacy fuzzy candidate detection remains event-local, but all uncertain
  // alias/name matches now require explicit review; it never transfers ownership.
  const { possibleMatches, unlinkedEarners, badgeEmailConflicts } = materializingBadgeOnlyAttendees
    ? { possibleMatches: [], unlinkedEarners: [], badgeEmailConflicts: event.badgeEmailConflicts ?? [] }
    : await runFuzzyMatch(event, badgedUsers);

  // ── 4. Recalculate engagement tiers (now reflecting any auto-merged emails) ─
  // Resolve badge attribution once so metrics and engagement use exactly the
  // same event-scoped human assignments. For virtual events, keep Zoom tiers for
  // non-earners while promoting badge earners to premium.
  const attribution = await recalculateBadgeAttribution(
    event.eventAttendees ?? [],
    badgedUsers,
    event.badgeEarnerAssignments ?? [],
    !!event.zoomStats
  );
  const updatedEventAttendees = attribution.eventAttendees;
  const { badgedAttendees, badgesByAttendees } = attribution;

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
  const db = await getDb();
  await options.beforePersist?.();
  const persisted = await db.collection<IEvent>('events').updateOne({ _id: new ObjectId(eventId), attendeeIdentityRevision: event.attendeeIdentityRevision ?? { $exists: false } }, { $set: {
    sessions: updatedSessions as IEvent['sessions'],
    badgedUsers,
    ...(updatedEventAttendees !== event.eventAttendees ? { eventAttendees: updatedEventAttendees } : {}),
    ...(materializingBadgeOnlyAttendees ? {
      attendeeListImported: false,
      attendeeListSource: 'badge-derived' as const,
    } : {}),
    possibleMatches,
    unlinkedEarners,
    badgeEmailConflicts,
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
  }, $inc: { attendeeIdentityRevision: 1 } });
  if (persisted.modifiedCount !== 1) throw new Error('Event review decisions changed during badge sync; retry refresh');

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
export async function promoteBadgeEarnersToPremium(
  eventAttendees: IEvent['eventAttendees'] & {},
  badgedUsers: { emails: string[]; badges: string[] }[],
  assignments: { emails: string[]; attendeeId: string | null }[] = []
): Promise<IEvent['eventAttendees'] & {}> {
  return (await recalculateBadgeAttribution(eventAttendees, badgedUsers, assignments, true)).eventAttendees;
}

// ─── Fuzzy match pipeline ─────────────────────────────────────────────────────

async function runFuzzyMatch(
  event: IEvent,
  badgedUsers: { name: string; emails: string[]; badges: string[] }[],
): Promise<{ possibleMatches: IPossibleMatch[]; unlinkedEarners: IUnlinkedEarner[]; badgeEmailConflicts: IBadgeEmailConflict[] }> {
  const possibleMatches: IPossibleMatch[] = [];
  const unlinkedEarners: IUnlinkedEarner[] = [];
  const badgeEmailConflicts: IBadgeEmailConflict[] = [];

  if (!event.eventAttendees?.length) {
    // No attendee list — all badge earners are unlinked
    for (const bu of badgedUsers) {
      unlinkedEarners.push({ name: bu.name, emails: bu.emails, badges: bu.badges });
    }
    return { possibleMatches, unlinkedEarners, badgeEmailConflicts: event.badgeEmailConflicts ?? [] };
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

  const denials = await db.collection<IGlobalIdentityDenial>('attendeeIdentityDenials').find({}).toArray();
  const assignedKeys = new Set((event.badgeEarnerAssignments ?? []).map(assignment => reviewDigest(reviewEmails(assignment.emails))));
  for (const bu of badgedUsers) {
    if (assignedKeys.has(reviewDigest(reviewEmails(bu.emails)))) continue;
    const deniedIds = new Set(denials.filter(denial => denial.emails.some(email => reviewEmails(bu.emails).includes(email))).flatMap(denial => denial.attendeeIds.map(id => id.toHexString())));
    // Step 0: exact email match — already handled by existing badge sync logic
    const exactMatch = bu.emails.some(e => attendeeIdByExactEmail.has(e.toLowerCase()));
    if (exactMatch) continue; // already linked, skip fuzzy

    const result = findMatch(bu.emails, bu.name,
      new Map([...attendeeIdByNormalizedEmail].filter(([, id]) => !deniedIds.has(id))),
      new Map([...attendeeNameById].filter(([id]) => !deniedIds.has(id))));

    // User said "not the same person" for this pair — don't merge or re-suggest.
    if (result.attendeeId && isRejected(result.attendeeId, bu.emails)) {
      unlinkedEarners.push({ name: bu.name, emails: bu.emails, badges: bu.badges });
      continue;
    }

    if (result.confidence === 'auto' && result.attendeeId) {
      // Strong fuzzy evidence is review-only. Name/dot/+ similarity must not
      // bypass explicit global approval or contradict a durable identity denial.
      const owners = await db.collection<IAttendee>('attendees').find({ emails: { $in: reviewEmails(bu.emails) }, _id: { $ne: new ObjectId(result.attendeeId) } }).toArray();
      const conflicts = owners.flatMap(owner => owner.emails.filter(email => reviewEmails(bu.emails).includes(email.trim().toLowerCase())).map(email => ({ email, ownedBy: owner._id! })));
      if (conflicts.length > 0) {
        const attendee = attendeeDocs.find(doc => doc._id!.toHexString() === result.attendeeId);
        badgeEmailConflicts.push({ name: bu.name, emails: bu.emails, badges: bu.badges, attendeeId: result.attendeeId,
          attendeeName: attendee?.name ?? '', attendeeEmail: attendee?.emails[0] ?? '', confidence: result.score,
          conflicts: conflicts.map(conflict => ({ email: conflict.email, ownedBy: conflict.ownedBy.toHexString() })) });
      }
      if (!conflicts.length) {
        const attendee = attendeeDocs.find(doc => doc._id!.toHexString() === result.attendeeId);
        possibleMatches.push({ badgedUserName: bu.name, badgedUserEmails: bu.emails, badges: bu.badges,
          attendeeId: result.attendeeId, attendeeName: attendee?.name ?? '', attendeeEmail: attendee?.emails[0] ?? '', confidence: result.score });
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

  // Preserve historical blocked evidence even if provider observations disappear.
  const keys = new Set(badgeEmailConflicts.map(item => `${item.attendeeId}:${reviewDigest(reviewEmails(item.emails))}`));
  for (const conflict of event.badgeEmailConflicts ?? []) {
    if (!keys.has(`${conflict.attendeeId}:${reviewDigest(reviewEmails(conflict.emails))}`)) badgeEmailConflicts.push(conflict);
  }
  return { possibleMatches, unlinkedEarners, badgeEmailConflicts };
}

/** Event-local reviewed attribution uses the same rules and plan cascade, without refetching deliveries. */
export async function recalculateEventBadgeAttribution(eventId: string, options: { deferPlans?: boolean } = {}): Promise<void> {
  const event = await findEventById(eventId);
  if (!event) throw new Error('Event not found');
  if (canonicalAuthorityEnabled()) {
    // Review repair uses retained, immutable evidence, not an unreviewed provider refresh.
    // This works during provider outages and never discards historical earned records.
    const db = await getDb();
    const checkpoint = await db.collection<import('@/server/models/attendeeHistory').IAttendeeProjectionState>('attendeeProjectionStates').findOne({ _id: new ObjectId(eventId) });
    if (!checkpoint) throw new Error('History unavailable; approved source backfill required');
    const ids = [...new Map(checkpoint.earned.map(o => [String(o.deliveryId), o.deliveryId])).values()];
    const deliveries = await db.collection<import('@/server/models/attendeeHistory').IBadgeDelivery>('badgeDeliveries').find({ _id: { $in: ids } }).toArray();
    if (deliveries.length !== ids.length) throw new Error('Retained earned source missing; reviewed recovery required');
    await ingestEventHistory(new ObjectId(eventId), deliveries.map(d => d.source), eventHistoryDigest(event), undefined, {});
    if (!options.deferPlans) await recalculatePlansForEvent(eventId);
    return;
  }
  const attribution = await recalculateBadgeAttribution(event.eventAttendees ?? [], event.badgedUsers ?? [], event.badgeEarnerAssignments ?? [], !!event.zoomStats);
  const total = resolveAttendeeTotal({ virtual: !!event.location?.virtual, hasZoomStats: !!event.zoomStats,
    eventAttendees: attribution.eventAttendees, badgedAttendees: attribution.badgedAttendees,
    currentTotal: event.report?.attendees?.total, totalIsManual: event.report?.attendees?.totalIsManual });
  const db = await getDb();
  const result = await db.collection<IEvent>('events').updateOne({ _id: new ObjectId(eventId), attendeeIdentityRevision: event.attendeeIdentityRevision ?? { $exists: false } }, { $set: {
    eventAttendees: attribution.eventAttendees,
    report: { ...event.report, attendees: { ...event.report?.attendees, total, badgedAttendees: attribution.badgedAttendees, badgesByAttendees: attribution.badgesByAttendees } },
  }, $inc: { attendeeIdentityRevision: 1 } });
  if (result.modifiedCount !== 1) throw new Error('Event changed during attribution recalculation');
  if (!options.deferPlans) await recalculatePlansForEvent(eventId);
}
