import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findEventById, updateEvent } from '@/server/repositories/eventRepository';
import { attachEmailsToAttendee } from '@/server/repositories/attendeeRepository';
import { IRejectedMatch } from '@/server/models/event';
import { syncEventBadges } from '@/lib/badgeSync';

type RouteParams = { params: Promise<{ id: string }> };

// Resolve a possible badge-earner ↔ attendee match flagged during badge sync.
//   approve → merge the earner's emails into the attendee, then re-sync so the
//             attendee is recognised as a badge earner (promoted to premium).
//   reject  → record the (earner email → attendee) pair as rejected so it is
//             never re-suggested, then re-sync to drop it from possibleMatches.
export async function POST(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    try {
      const { id } = await params;
      const event = await findEventById(id);
      if (!event) {
        return NextResponse.json({ error: 'Event not found' }, { status: 404 });
      }

      const body = await request.json();
      const { attendeeId, badgedUserEmails, action } = body as {
        attendeeId?: string;
        badgedUserEmails?: string[];
        action?: 'approve' | 'reject';
      };

      if (!attendeeId || !ObjectId.isValid(attendeeId)) {
        return NextResponse.json({ error: 'Valid attendeeId is required' }, { status: 400 });
      }
      if (!Array.isArray(badgedUserEmails) || badgedUserEmails.length === 0) {
        return NextResponse.json({ error: 'badgedUserEmails is required' }, { status: 400 });
      }
      if (action !== 'approve' && action !== 'reject') {
        return NextResponse.json({ error: 'action must be "approve" or "reject"' }, { status: 400 });
      }

      const emails = badgedUserEmails.map(e => e.toLowerCase().trim()).filter(Boolean);

      if (action === 'approve') {
        // `attendees.emails` is unique, so an address already held by another
        // attendee is reported rather than duplicated. That means the two
        // records are the same person and need consolidating (merge-attendees).
        const { added, conflicts } = await attachEmailsToAttendee(attendeeId, emails);
        if (conflicts.length > 0 && added.length === 0) {
          return NextResponse.json({
            error: 'Those emails already belong to another attendee record.',
            conflicts: conflicts.map(c => ({ email: c.email, attendeeId: c.ownedBy.toString() })),
          }, { status: 409 });
        }
        if (conflicts.length > 0) {
          console.warn(
            `[resolve-match] partial merge: ${conflicts.map(c => c.email).join(', ')} already held elsewhere`
          );
        }
      } else {
        // Append rejected pairs (deduped) so the sync never re-suggests them.
        const existing = event.rejectedMatches ?? [];
        const have = new Set(existing.map(r => `${r.attendeeId}|${r.earnerEmail.toLowerCase()}`));
        const additions: IRejectedMatch[] = emails
          .filter(e => !have.has(`${attendeeId}|${e}`))
          .map(e => ({ attendeeId, earnerEmail: e }));
        await updateEvent(id, { rejectedMatches: [...existing, ...additions] } as never);
      }

      // Re-run badge sync so engagement, counts, and possibleMatches all reflect
      // the resolution. Falls through gracefully if the event has no badge links.
      const result = await syncEventBadges(id);

      return NextResponse.json({ ok: true, action, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected error resolving match';
      console.error(`[resolve-match] ERROR: ${message}`, err);
      return NextResponse.json({ error: `Resolve failed: ${message}` }, { status: 500 });
    }
  });
}
