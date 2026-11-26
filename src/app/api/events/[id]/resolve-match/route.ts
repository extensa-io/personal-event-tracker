import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findEventById, updateEvent } from '@/server/repositories/eventRepository';
import { attachEmailsToAttendee, recalculateBadgeAttribution, upsertAttendee } from '@/server/repositories/attendeeRepository';
import { IRejectedMatch } from '@/server/models/event';
import { syncEventBadges } from '@/lib/badgeSync';
import { recalculatePlansForEvent } from '@/lib/plans';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';

type RouteParams = { params: Promise<{ id: string }> };
type Resolution = {
  attendeeId?: string;
  badgedUserEmails?: string[];
  action?: 'approve' | 'reject';
};
type EarnerAssignment = { emails?: string[]; attendeeId?: string | null };

// Apply a group of possible-match decisions together. Approvals require a full
// badge sync to recalculate attendee metrics; batching ensures it runs once.
export async function POST(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    try {
      const { id } = await params;
      const event = await findEventById(id);
      if (!event) {
        return NextResponse.json({ error: 'Event not found' }, { status: 404 });
      }

      const body = await request.json() as { resolutions?: Resolution[]; assignments?: EarnerAssignment[] } & Resolution;

      if (body.assignments) {
        if (!Array.isArray(body.assignments) || body.assignments.length === 0) {
          return NextResponse.json({ error: 'At least one assignment is required' }, { status: 400 });
        }
        const rosterIds = new Set((event.eventAttendees ?? []).map(row => row.attendeeId.toString()));
        const users = event.badgedUsers ?? [];
        const identityKey = (emails: string[]) => emails.map(email => email.toLowerCase().trim()).sort().join('|');
        const assignments = [];
        const addedRows = [];
        for (const item of body.assignments) {
          if (!Array.isArray(item.emails) || item.emails.length === 0 || item.emails.some(email => typeof email !== 'string')) {
            return NextResponse.json({ error: 'Each assignment requires earner emails' }, { status: 400 });
          }
          const emails = [...new Set(item.emails.map(email => email.toLowerCase().trim()).filter(Boolean))];
          const user = users.find(candidate => identityKey(candidate.emails) === identityKey(emails));
          if (!user) {
            return NextResponse.json({ error: 'Badge earner identity not found; refresh and try again.' }, { status: 409 });
          }
          let attendeeId = item.attendeeId ?? null;
          if (attendeeId === 'new') {
            const id = await upsertAttendee({ name: user.name, email: user.emails[0], company: '', jobTitle: '' });
            attendeeId = id.toString();
            // Upsert may return someone already on the roster (including a
            // previous "new attendee" decision). Never append them twice.
            if (!rosterIds.has(attendeeId)) {
              rosterIds.add(attendeeId);
              addedRows.push({ attendeeId: id, engagement: 'premium' as const });
            }
          }
          if (attendeeId !== null && (!ObjectId.isValid(attendeeId) || !rosterIds.has(attendeeId))) {
            return NextResponse.json({ error: 'Assignment must point to an attendee on this event roster or null.' }, { status: 400 });
          }
          assignments.push({ emails: user.emails, attendeeId });
        }
        const byIdentity = new Map((event.badgeEarnerAssignments ?? []).map(item => [identityKey(item.emails), item]));
        for (const assignment of assignments) byIdentity.set(identityKey(assignment.emails), assignment);
        const badgeEarnerAssignments = [...byIdentity.values()];
        await updateEvent(id, { badgeEarnerAssignments } as never);

        // Assignment changes only event-local attribution; skills-platform badge
        // data is unchanged. Recompute affected metrics directly instead of
        // re-fetching badge deliveries, which can take around a minute.
        const attribution = await recalculateBadgeAttribution(
          [...(event.eventAttendees ?? []), ...addedRows],
          event.badgedUsers ?? [],
          badgeEarnerAssignments,
          !!event.zoomStats
        );
        const { eventAttendees, badgedAttendees, badgesByAttendees } = attribution;
        const total = resolveAttendeeTotal({
          virtual: !!event.location?.virtual,
          hasZoomStats: !!event.zoomStats,
          eventAttendees,
          badgedAttendees,
          currentTotal: event.report?.attendees?.total,
          totalIsManual: event.report?.attendees?.totalIsManual,
        });
        await updateEvent(id, {
          badgeEarnerAssignments,
          eventAttendees,
          unlinkedEarners: (event.unlinkedEarners ?? []).filter(earner => !byIdentity.has(identityKey(earner.emails))),
          possibleMatches: (event.possibleMatches ?? []).filter(match => !byIdentity.has(identityKey(match.badgedUserEmails))),
          report: {
            ...event.report,
            attendees: {
              ...event.report?.attendees,
              badgedAttendees,
              badgesByAttendees,
              total,
            },
          },
        } as never);
        await recalculatePlansForEvent(id);
        return NextResponse.json({ ok: true, action: 'assign', result: { badgedAttendees, badgesByAttendees } });
      }

      // Keep accepting the original single-resolution payload for existing API clients.
      const resolutions = body.resolutions ?? [body];
      if (!Array.isArray(resolutions) || resolutions.length === 0) {
        return NextResponse.json({ error: 'At least one resolution is required' }, { status: 400 });
      }

      const normalized: { attendeeId: string; emails: string[]; action: 'approve' | 'reject' }[] = [];
      for (const resolution of resolutions) {
        const { attendeeId, badgedUserEmails, action } = resolution;
        if (!attendeeId || !ObjectId.isValid(attendeeId)) {
          return NextResponse.json({ error: 'Valid attendeeId is required' }, { status: 400 });
        }
        if (!Array.isArray(badgedUserEmails) || badgedUserEmails.length === 0) {
          return NextResponse.json({ error: 'badgedUserEmails is required' }, { status: 400 });
        }
        if (action !== 'approve' && action !== 'reject') {
          return NextResponse.json({ error: 'action must be "approve" or "reject"' }, { status: 400 });
        }

        const emails = [...new Set(badgedUserEmails.map(email => email.toLowerCase().trim()).filter(Boolean))];
        if (emails.length === 0) {
          return NextResponse.json({ error: 'At least one valid email is required' }, { status: 400 });
        }
        const isCurrentMatch = (event.possibleMatches ?? []).some(match =>
          match.attendeeId === attendeeId && match.badgedUserEmails.some(email => emails.includes(email.toLowerCase().trim()))
        );
        if (!isCurrentMatch) {
          return NextResponse.json({ error: 'This possible match is no longer available; refresh and try again.' }, { status: 409 });
        }
        normalized.push({ attendeeId, emails, action });
      }

      const rejected = normalized.filter(resolution => resolution.action === 'reject');
      const existingRejected = event.rejectedMatches ?? [];
      const have = new Set(existingRejected.map(match => `${match.attendeeId}|${match.earnerEmail.toLowerCase()}`));
      const additions: IRejectedMatch[] = rejected.flatMap(({ attendeeId, emails }) =>
        emails.filter(email => !have.has(`${attendeeId}|${email}`)).map(earnerEmail => ({ attendeeId, earnerEmail }))
      );

      const approvals = normalized.filter(resolution => resolution.action === 'approve');
      for (const { attendeeId, emails } of approvals) {
        // `attendees.emails` is unique, so an address already held by another
        // attendee is reported rather than duplicated. Partial merges are logged.
        const { added, conflicts } = await attachEmailsToAttendee(attendeeId, emails);
        if (conflicts.length > 0 && added.length === 0) {
          return NextResponse.json({
            error: 'Those emails already belong to another attendee record.',
            conflicts: conflicts.map(conflict => ({ email: conflict.email, attendeeId: conflict.ownedBy.toString() })),
          }, { status: 409 });
        }
        if (conflicts.length > 0) {
          console.warn(
            `[resolve-match] partial merge: ${conflicts.map(conflict => conflict.email).join(', ')} already held elsewhere`
          );
        }
      }

      if (additions.length > 0) {
        await updateEvent(id, { rejectedMatches: [...existingRejected, ...additions] } as never);
      }

      // When every decision is a rejection, no badge-derived metrics change, so
      // update the review queues directly without contacting the skills database.
      if (approvals.length === 0) {
        const rejectedEmails = new Set(rejected.flatMap(({ emails }) => emails));
        const rejectedMatches = (event.possibleMatches ?? []).filter(match =>
          rejected.some(resolution => resolution.attendeeId === match.attendeeId &&
            match.badgedUserEmails.some(email => rejectedEmails.has(email.toLowerCase().trim())))
        );
        const possibleMatches = (event.possibleMatches ?? []).filter(match => !rejectedMatches.includes(match));
        const unlinkedEarners = [...(event.unlinkedEarners ?? [])];
        for (const match of rejectedMatches) {
          const alreadyUnlinked = unlinkedEarners.some(earner =>
            earner.emails.some(email => match.badgedUserEmails.some(rejectedEmail => email.toLowerCase() === rejectedEmail.toLowerCase()))
          );
          if (!alreadyUnlinked) {
            unlinkedEarners.push({ name: match.badgedUserName, emails: match.badgedUserEmails, badges: match.badges });
          }
        }
        await updateEvent(id, { possibleMatches, unlinkedEarners } as never);
        return NextResponse.json({ ok: true, action: 'apply', result: null });
      }

      // Exactly one full sync for the batch, regardless of the number of approvals.
      const result = await syncEventBadges(id);
      return NextResponse.json({ ok: true, action: 'apply', result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected error resolving match';
      console.error(`[resolve-match] ERROR: ${message}`, err);
      return NextResponse.json({ error: `Resolve failed: ${message}` }, { status: 500 });
    }
  });
}
