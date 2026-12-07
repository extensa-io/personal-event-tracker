# Canonical authority — controlled rollout (Phase 6, in progress)

## Dependency-scoped merge repair

New checkpoint writes include `identityDependencies.version = 1`: referenced attendee
IDs/redirect chains, observed alias-owner lookup keys (including unowned emails), and
retained source identity IDs. Freshness uses scoped identity and reviewed-source-policy
fingerprints. Old checkpoints without this metadata retain global invalidation until
rebuilt from retained evidence; do not relabel their digests. Older deployed readers
will fail closed on the new fingerprint, so rollback requires restoring compatible
readers/data under reviewed recovery, not bypassing freshness. No bulk production
conversion is performed automatically.

Merge repair queries dependent checkpoint references/alias keys plus legacy checkpoints
and affected rosters. Events repair first without plan cascades; pending plans persist
separately and recalculate once after ready histories. Plan-only retries do not rewrite
completed history. Event and plan batches remain bounded and idempotent. Global profile
reads are still used to resolve alias ownership; no database-index migration is implied.
Existing installations with many old checkpoints may still require broad first repairs.

## Disabled by default

`ATTENDEE_CANONICAL_AUTHORITY=approved` is an operator-only deployment switch. No
route or client accepts it. Do NOT enable it from code verification alone. Production
cutover, deployment, migrations, global merges and hosted queue/private AI enablement
require their own approvals. Existing queue/AI flags remain independent and disabled.

## Authority contract

`authority.ts` reads each event scope, identities, participation, checkpoints, plan membership
and reviewed source policy in one MongoDB snapshot transaction. Report publication/AI
contexts, plan detail/export and presenter stats reuse captured data for all derived
aggregates; they do not fetch a second version for badges/people. Source-policy decisions
fingerprint checkpoints separately from aliases, so a confirmed/shared/reassigned source
decision makes prior checkpoints stale until ingestion incorporates it. Operations on the session are sequential (MongoDB does
not support parallel transaction operations). Missing/stale/issues checkpoints fail
closed through `CanonicalProjectionUnavailable`; there is no fallback to a competing
legacy counter when authority is enabled. Historical no-source nonzero badge metrics
also block readiness instead of becoming zero. A ready shadow checkpoint alone is not
permission to activate authority.

Event compatibility reads derive report/roster output without writing stored counters.
`badgeSync.ts` is the canonical refresh orchestrator. Fetch earned source evidence before
transactions; ingestion then atomically commits history, checkpoint, sessions, roster and
compatibility metrics. A quarantine or source-ownership/definition failure rolls back
those writes. Plan cascades finish before refresh success. Cancellation does not undo
already committed work. Repeated refresh is idempotent; repair failed cascades by retry.
Imports/form saves may already have committed source metadata before refresh fails:
never claim the whole multi-step operation rolled back. Their checkpoint becomes stale,
so canonical reads refuse partial results until refresh succeeds.

Review recalculation uses retained immutable deliveries, not a provider refresh. Global
merge repair includes every existing checkpoint (identity fingerprints are global),
including off-roster histories; the decision stores immutable scope and pending event IDs.
Each confirmation repairs at most five event histories, attempts all selected items and
retries failed cascades once after those checkpoints are rebuilt. Remaining/failed IDs
stay durable. The response truthfully requires another same-confirmation retry; there is
NO background repair executor. Full hosted runtime-budget verification remains pending.
Published report snapshots and identity ownership never change during event-only repair.

No same-name person grouping is used in canonical calculations. Email normalization
is trim/lowercase only. Event assignments do not transfer global earned ownership.
Unknown/badge-derived roster associations remain visible but do not confirm attendance.
Manual attendance totals stay pinned through `resolveAttendeeTotal`. Canonical-mode
hard deletion refuses events with retained checkpoints or plan references; use a reviewed
archival workflow instead of creating dangling historical references.

Scope badge totals are distinct person/template achievements; event sums are not unique
scope badges. Stats attendance totals are attendance occurrences. Presenter badge metrics
are session-scoped; attendance stays event-level. Different templates can share labels.

## Publication and privacy

New report publications capture a server-owned versioned `dataSnapshot`. Published
rendering never recomputes its appendix from current source data. Historical reports
without snapshots show their authored content only; creating an archival snapshot for
an old publication needs an explicit reviewed operation. Unpublish/edit/republish to
replace a scope snapshot. Caller-supplied snapshots are ignored. Authored Markdown is
not automatically redacted: review historic content before public publication.

Quote attribution is first name plus uppercase surname initial, company permitted.
Names containing email addresses are omitted. Source CSV rows must not be logged.
Full plan reports require active authorization as well as their existing share token;
a token alone no longer grants attendee email/full-surname access. Public summary plan
reports remain live reports, not immutable authored report publications.

## Before enabling

1. Refresh encrypted backups and verify isolated restore/recovery receipts.
2. Run a read-only all-event invariant audit using `auditCanonicalInvariants` on a
   consistent reviewed snapshot; validate aliases, redirects, history references,
   source uniqueness, one-definition equality, manual totals and checkpoint readiness.
   Include plans in the audit input: validate plan event membership and attendee references,
   event review/assignment references, immutable provenance references, and checkpoint/
   achievement delivery and event-specific session references. A partial snapshot without
   plans cannot claim all-plan reference verification.
3. Reconcile event/presenter/plan/FY/quarter scopes. Review every changed aggregate;
   do not overwrite historical no-source badges or infer unknown-source attendance.
4. Verify unresolved-source AND event-attribution queue coverage. Existing 184 retained
   attribution issue observations are not resolved by migration or this code.
5. Rehearse event/import/refresh/review/profile/plan/stats/report workflows on isolated
   replica-set fixtures; measure largest-event transaction and hosting budgets.
6. Obtain human keyboard/phone/portrait/desktop acceptance and reviewed cutover approval.
7. Hosted queue/OIDC/private-trigger/runtime verification must PASS before queue enablement.

## Monitoring and recovery

Monitor canonical unavailable errors by state/count only (no source names/emails),
checkpoint age/digests, dispatching/stalled jobs, lease expiries, bounded failures and
plan cascade failures. Missing/stale/issue counts are actionable, not successful zeros.
This version provides pure audit output and failure behavior; automated external alert
transport is not configured. Do not claim a monitoring integration that does not exist.

On failure: disable canonical authority, stop new queue work, preserve checkpoints/source
archives and immutable receipts. Disabling the switch restores legacy READ behavior;
it does NOT undo compatibility writes. Restore only reviewed receipt-listed changes via
existing conditional recovery tooling, refusing newer edits. Never broadly restore a
live database or delete histories. Re-enabling requires a new consistent audit and approval.

No automatic retention deletion is introduced: identity/source/recovery evidence and
published snapshots stay retained pending a separately reviewed retention policy.

## Remaining verification

Phase 6 is not complete. Production approval, all-event snapshot audit and aggregate
review, full authenticated browser walkthrough, human acceptance and legacy removal
are still required. Composite canonical report/stats/plan reads and source-decision
freshness are now implemented/tested; remaining full write-path and operational audit
must verify no ungated legacy consumer escapes. The legacy implementation is intentionally retained behind the
inactive rollout switch until the reviewed cutover/recovery gate, not a second active
canonical authority.
