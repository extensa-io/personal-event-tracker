import { ObjectId } from 'mongodb';
import getClientPromise, { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';
import { IAttendee } from '@/server/models/attendee';
import { rebuildBadgeDerivedRoster } from '@/lib/badgeDerivedRoster';
import { recalculateBadgeAttribution } from '@/server/repositories/attendeeRepository';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';
import { recalculatePlansForEvent } from '@/lib/plans';

// Recalculate from the stored skills snapshot. Does not run fuzzy matching or
// invent human identity decisions. Unknown legacy rosters are never replaced.
async function main() {
  const apply = process.argv.includes('--apply');
  const identity = (emails: string[]) => emails.map(e => e.toLowerCase().trim()).sort().join('|');
  try {
    const db = await getDb();
    const events = await db.collection<IEvent>('events').find().toArray();
    const results = [];
    for (const event of events) {
      // No earner snapshot is not evidence of zero historical attendance/badges.
      if (!event.badgedUsers?.length) {
        results.push({ id: event._id.toString(), name: event.name, rebuilt: false,
          source: event.attendeeListSource, before: event.report?.attendees,
          after: event.report?.attendees, skipped: 'No stored earner snapshot' });
        continue;
      }
      const users = (event.badgedUsers ?? []).filter(user =>
        !user.emails.length || !user.emails.every(email => /@mongodb\.com$/i.test(email.trim()))
      );
      const assignments = event.badgeEarnerAssignments ?? [];
      const imported = event.attendeeListSource === 'imported' || event.attendeeListImported === true || !!event.zoomStats;
      const rebuild = !imported && (event.attendeeListSource === 'badge-derived' ||
        event.attendeeListSource === 'no-roster' || event.attendeeListImported === false || !event.eventAttendees?.length);
      // Materialization upserts profiles, so dry-run preserves current rows.
      const rows = rebuild && apply ? await rebuildBadgeDerivedRoster(users, assignments) : event.eventAttendees ?? [];
      const attribution = await recalculateBadgeAttribution(rows, users, assignments, !!event.zoomStats);
      const total = resolveAttendeeTotal({
        virtual: !!event.location?.virtual,
        hasZoomStats: !!event.zoomStats,
        eventAttendees: attribution.eventAttendees,
        badgedAttendees: attribution.badgedAttendees,
        currentTotal: event.report?.attendees?.total,
        totalIsManual: event.report?.attendees?.totalIsManual,
      });
      const totalBadges = users.reduce((sum, user) => sum + user.badges.length, 0);
      const attendeeIds = rows.map(row => new ObjectId(row.attendeeId));
      const docs = attendeeIds.length ? await db.collection<IAttendee>('attendees').find({ _id: { $in: attendeeIds } }).toArray() : [];
      const rosterIds = new Set(rows.map(row => row.attendeeId.toString()));
      const rosterEmails = new Set(docs.flatMap(doc => doc.emails.map(email => email.toLowerCase())));
      const byIdentity = new Map(assignments.map(a => [identity(a.emails), a.attendeeId]));
      const unlinkedEarners = users.filter(user => {
        const key = identity(user.emails);
        if (byIdentity.has(key)) {
          const id = byIdentity.get(key);
          return !id || !rosterIds.has(id);
        }
        return !user.emails.some(email => rosterEmails.has(email.toLowerCase()));
      });
      const possibleMatches = (event.possibleMatches ?? []).filter(match => !byIdentity.has(identity(match.badgedUserEmails)));
      const attendees = { ...event.report?.attendees, total, totalBadges,
        badgedAttendees: attribution.badgedAttendees, badgesByAttendees: attribution.badgesByAttendees };
      if (apply) {
        await db.collection<IEvent>('events').updateOne({ _id: event._id }, { $set: {
          eventAttendees: attribution.eventAttendees,
          badgedUsers: users,
          ...(rebuild ? { attendeeListSource: 'badge-derived' as const, attendeeListImported: false } : {}),
          unlinkedEarners,
          possibleMatches,
          'report.attendees': attendees,
        } });
        await recalculatePlansForEvent(event._id.toString());
      }
      results.push({ id: event._id.toString(), name: event.name, rebuilt: rebuild && apply,
        source: rebuild && apply ? 'badge-derived' : event.attendeeListSource,
        before: event.report?.attendees, after: attendees,
        unlinked: unlinkedEarners.length, possibleMatches: possibleMatches.length });
    }
    console.log(JSON.stringify({ apply, scanned: events.length, rebuilt: results.filter(r => r.rebuilt).length, results }, null, 2));
  } finally {
    await (await getClientPromise()).close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
