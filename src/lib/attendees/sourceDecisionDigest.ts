import { digest } from './projections';
import type { SourceIdentityDecision } from './sourceIdentityReview';

/** Policy changes invalidate prior checkpoints even when aliases/redirects are unchanged. */
export function sourceDecisionDigest(decisions: SourceIdentityDecision[]): string | undefined {
  if (!decisions.length) return undefined; // Pre-policy checkpoints remain valid without decisions.
  return digest([...decisions].sort((a, b) => String(a._id).localeCompare(String(b._id)))
    .map(d => [d._id, d.action, d.attendeeId, d.revision, d.sourceObservationDigest]));
}
