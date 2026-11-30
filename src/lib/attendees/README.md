# Canonical histories and controlled authority

Phase 6 adds a disabled canonical read/refresh path; see `CUTOVER.md` for current
contracts, rollout gates and remaining verification. Phase 5 already applied all 52
production shadow checkpoints under separate reviewed migration approvals, retaining
quarantine and unchanged live metrics. No authority switch is authorized by that backfill.
The historical Phase 3 notes below describe the original service boundaries, not the
current production migration state. There is no product `/attendees/projections` screen.

Canonical comparisons now use one snapshot transaction per event scope. Canonical
refresh/materialization is invoked only when `ATTENDEE_CANONICAL_AUTHORITY=approved`;
that operator flag stays disabled until separately reviewed cutover. Source/private
archives remain retained. Published metric appendices are captured on publication,
not recomputed by public rendering.

## Boundaries

- `getEarnedBadgeSources` in `skillsRepository.ts` reads indexed passed deliveries,
  preserving delivery/account observations without grouping display names.
  The definition field is `details.meta.badgeTemplateId`, not `details.exam_id`.
- `ingestEventHistory(eventId, sources, expectedDigest)` is an internal explicit
  fixture/staged-backfill primitive. No route, action, render or refresh invokes it.
  Sources are fetched before its transaction. Event input digests must come from
  a reviewed read; production execution requires separately approved migration safeguards.
- `getCanonicalEventComparison`, `getCanonicalPlanComparison` and
  `getCanonicalStatsComparison` are read-only. The shared projection functions in
  `projections.ts` calculate compatibility output but do not write legacy reports,
  plan rosters or published snapshots.
- Existing `badgeSync.ts`, plan cascades, reports and stats retain current authority.
  Its legacy skills adapter remains intentionally unchanged until cutover; do not
  substitute shadow counts for live metrics based solely on test success.

## Identity and provenance

Email matching is trim+lowercase only. Names/account IDs alone never link people.
Historical duplicate alias owners remain conflict observations, not automatic backfill
merges. A source identity retains its original owner; reassignment to a different
canonical person fails pending reviewed resolution. Event-local assignments influence
confirmed-roster attribution, not global achievement ownership. Null assignments do
not suppress a person's global earned achievement or assert attendance.

Source delivery records are immutable/idempotent. Failed/in-progress rows are ignored.
Missing/conflicting template keys are quarantined. Repeated awards and aliases
produce one person/template achievement with retained event/session observations.
Absent earned timestamps remain null, never inferred from an event date.

Participation evidence survives roster replacement, while removed projections become
inactive. Imported/Zoom provenance confirms roster participation; badge-derived and
unknown rosters do not. Manual totals and Zoom engagement use `resolveAttendeeTotal`.

Merged source IDs stay in evidence and resolve through redirects at read time. Preview
counts affected history records. Reconciliation audits include a history digest;
compensation refuses subsequent history changes. Ingestion claims attendee revisions
inside its transaction so merges/backfills cannot silently race.

## State and limitations

`missing`, `stale`, `issues`, and `ready` are explicit shadow states. Readiness means
checkpoint input/identity digests match; it is not authority-cutover approval. Identity
fingerprints include ownership and redirects (not ingestion-only revision increments).
Any ownership change conservatively makes old checkpoints stale. Refresh execution,
checkpoint scheduling, production migration and published-report cutover are later phases.

The new histories use arrays of minimal evidence/observations within participation and
achievement documents, not growing profile arrays. Preflight must check document sizes
and bounded work before production rollout. Fixture ingestion is event-bounded, not a
durable bulk executor. Comparison reads span collections without a snapshot transaction;
concurrent writes can yield a conservative stale/inconsistent read. Live authority must
not depend on these shadow reads before the staged migration/cutover hardening.

## Inspection

Authenticated users can open `/attendees/projections` with an event ID, plan ID, or
FY/quarter/presenter scope. It shows separate attendance-occurrence/unique labels,
legacy/canonical deltas, state and source blocker codes, without source emails/IDs.
Profiles show deduplicated earned histories, source-account counts, canonical redirect
banners and event timelines, clearly labeled shadow. With no backfill, empty histories
mean unavailable data, not no earned badges.

Index declarations are in `src/scripts/indexes.ts`. Applying them is an operational
write requiring approval; collision preflight must precede enforcement. Tests use a
MongoDB Memory Server replica set and never require production fixture data.
