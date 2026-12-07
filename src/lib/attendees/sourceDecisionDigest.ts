import { digest } from './projections';
import type { IAttendeeProjectionState } from '@/server/models/attendeeHistory';
import type { SourceIdentityDecision } from './sourceIdentityReview';

export function checkpointSourceDecisionDigest(snapshot: IAttendeeProjectionState, decisions: SourceIdentityDecision[]): string | undefined {
  const ids = snapshot.identityDependencies?.sourceIdentityIds;
  return sourceDecisionDigest(ids ? decisions.filter(decision => ids.some(id => id.equals(decision._id))) : decisions);
}

/** Policy changes invalidate prior checkpoints even when aliases/redirects are unchanged. */
export function sourceDecisionDigest(decisions: SourceIdentityDecision[]): string | undefined {
  if (!decisions.length) return undefined; // Pre-policy checkpoints remain valid without decisions.
  return digest([...decisions].sort((a, b) => String(a._id).localeCompare(String(b._id)))
    .map(d => [d._id, d.action, d.attendeeId, d.revision, d.sourceObservationDigest]));
}
