import type { IEarnedBadgeSource } from '@/server/models/attendeeHistory';
import type { EventHistoryProjection } from './projections';
import { isMongoDBEmail } from '@/server/repositories/attendeeRepository';

/** Reconstruct legacy name/label aggregation on the SAME immutable earned-source snapshot.
 * Advisory diagnostic only: never use name grouping for canonical identity or write counters.
 * Decomposes total-badge delta without asserting that an unresolved observation is a person.
 */
export function reconcileBadgeDelta(sources: IEarnedBadgeSource[], projection: EventHistoryProjection) {
  const byEmail = new Map<string, { name: string; badges: Set<string> }>();
  let duplicateSources = 0;
  const seen = new Set<string>();
  for (const source of sources) {
    if (source.passed !== true) continue;
    if (seen.has(source.sourceId)) { duplicateSources++; continue; }
    seen.add(source.sourceId);
    const email = source.email.toLowerCase();
    const current = byEmail.get(email);
    if (current) current.badges.add(source.badgeName);
    else byEmail.set(email, { name: source.name, badges: new Set([source.badgeName]) });
  }
  const byName = new Map<string, { emails: string[]; badges: Set<string> }>();
  for (const [email, entry] of byEmail) {
    const name = entry.name.toLowerCase().trim().replace(/\s+/g, ' ');
    const current = byName.get(name);
    if (current) { current.emails.push(email); for (const badge of entry.badges) current.badges.add(badge); }
    else byName.set(name, { emails: [email], badges: new Set(entry.badges) });
  }
  const freshLegacyTotal = [...byName.values()].filter(group => !group.emails.length || !group.emails.every(isMongoDBEmail))
    .reduce((total, group) => total + group.badges.size, 0);
  const metric = projection.comparison.find(row => row.metric === 'totalBadges')!;
  return {
    storedLegacyTotal: metric.legacy,
    sameSnapshotLegacyNameLabelTotal: freshLegacyTotal,
    canonicalPersonTemplateTotal: metric.canonical,
    storedToFreshSourceDelta: freshLegacyTotal - metric.legacy,
    sameSnapshotAggregationDelta: metric.canonical - freshLegacyTotal,
    totalDelta: metric.delta,
    reconciles: metric.delta === freshLegacyTotal - metric.legacy + metric.canonical - freshLegacyTotal,
    duplicateEventSourceObservations: duplicateSources,
    legacyNameGroupsWithMultipleEmails: [...byName.values()].filter(group => group.emails.length > 1).length,
    limitations: [
      'Stored-to-fresh delta is snapshot/stored-pipeline discrepancy, not proof of newly earned awards',
      'Source adapter normalizes emails/names; historical raw formatting is not retained in this comparison',
      'Same-snapshot delta combines person/alias/template/staff/unresolved grouping differences; not automatic identity confirmation',
      'No attribution, identity ownership, attendance or live metric writes',
    ],
  };
}
