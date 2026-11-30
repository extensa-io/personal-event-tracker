import type { IReport } from '@/server/models/report';
import { resolveScopeToEvents, applyPresenterFilter, aggregateAttendees, aggregateBadges, computeScopeStats, collectQuotes, scopedEventsFromSnapshot } from './report-scope';

import { canonicalAuthorityEnabled, readCanonicalScope } from './attendees/authority';

/** Publication captures metrics once. Historical reports without a snapshot show no live data appendix. */
export async function captureReportSnapshot(report: Pick<IReport, 'scope' | 'presenter'>) {
  if (!report.scope) return null;
  const snapshot = canonicalAuthorityEnabled() ? await readCanonicalScope({}, report.presenter, undefined, report.scope) : null;
  const events = snapshot ? scopedEventsFromSnapshot(snapshot) : await applyPresenterFilter(await resolveScopeToEvents(report.scope), report.presenter);
  const attendees = await aggregateAttendees(events);
  return { version: 1 as const, capturedAt: new Date(),
    badges: await aggregateBadges(events, attendees, report.presenter),
    stats: computeScopeStats(events, attendees), quotes: collectQuotes(events) };
}
