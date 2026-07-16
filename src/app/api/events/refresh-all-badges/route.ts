import { NextRequest, NextResponse } from 'next/server';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findAllEvents } from '@/server/repositories/eventRepository';
import { syncEventBadges } from '@/lib/badgeSync';

/**
 * Bulk badge refresh: runs the shared syncEventBadges pipeline over every event,
 * one at a time. Each event cascades to its parent plan on its own. A single
 * event failing (or having no badge links) never aborts the run; it is tallied
 * and the loop continues.
 */
export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const events = await findAllEvents();

    let refreshed = 0;
    let skipped = 0;
    let failed = 0;
    let totalBadges = 0;
    const failures: { id: string; name: string; error: string }[] = [];

    for (const event of events) {
      const id = event._id.toString();
      try {
        const result = await syncEventBadges(id);
        if (result) {
          refreshed++;
          totalBadges += result.totalBadges;
        } else {
          // No badge links in sessions, or skills DB was unavailable for this event.
          skipped++;
        }
      } catch (err) {
        failed++;
        failures.push({ id, name: event.name, error: (err as Error).message });
      }
    }

    return NextResponse.json({
      total: events.length,
      refreshed,
      skipped,
      failed,
      totalBadges,
      failures,
    });
  });
}
