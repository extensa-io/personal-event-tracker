import { describe, expect, it } from 'vitest';
import { reconcileBadgeDelta } from '@/lib/attendees/migrationReconciliation';
import type { EventHistoryProjection } from '@/lib/attendees/projections';
import type { IEarnedBadgeSource } from '@/server/models/attendeeHistory';
const source = (id: string, email: string, name = 'Synthetic Name'): IEarnedBadgeSource => ({ sourceId: id, email, name, provider: 'skills', passed: true,
  badgeName: 'Badge', templateId: 'template', accountId: null, coursePath: '/learn/course/example/', earnedAt: null });
const projection = (legacy: number, canonical: number) => ({ comparison: [{ metric: 'totalBadges', legacy, canonical, delta: canonical - legacy }] }) as EventHistoryProjection;
describe('Read-only same-snapshot badge delta bridge', () => {
  it('separates fresh source discrepancy from unsafe legacy name collapsing without adopting it as identity', () => {
    const result = reconcileBadgeDelta([source('1', 'a@example.com'), source('2', 'b@example.com')], projection(0, 2));
    expect(result).toMatchObject({ sameSnapshotLegacyNameLabelTotal: 1, storedToFreshSourceDelta: 1, sameSnapshotAggregationDelta: 1, totalDelta: 2, reconciles: true, legacyNameGroupsWithMultipleEmails: 1 });
  });
  it('ignores duplicated event observations and excludes staff-only groups', () => {
    const a = source('1', 'a@example.com');
    expect(reconcileBadgeDelta([a, a, source('2', 'staff@mongodb.com', 'Staff')], projection(1, 1)))
      .toMatchObject({ sameSnapshotLegacyNameLabelTotal: 1, duplicateEventSourceObservations: 1, totalDelta: 0 });
  });
});
