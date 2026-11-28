# Durable refresh and staged migration

## Default and rollout gates

`ATTENDEE_REFRESH_JOBS_ENABLED=true` enables producer AND consumer. Unset by default;
no environment flags were changed by implementation. Before enabling: approve deployment,
verify hosted queue delivery/private trigger/OIDC with an isolated DB, configure billing
alerts and verify 300s execution budgets. Local broker verification is not hosted proof.
`ATTENDEE_HISTORY_BACKFILL_ENABLED=approved` additionally enables internal reviewed
history migration; an immutable admin approval/manifest/cohort is still required.
No production refresh/index/backfill/identity merge is authorized by building the feature.
Private AI flags/policy remain separate and disabled.

## Execution

- MongoDB `attendeeProcessingJobs`: at most 200 snapshotted events, one per invocation,
  25 most recent runs returned. Larger installations fail explicitly and need cohorts,
  not silently truncated all-event jobs.
- Real @vercel/queue topic `attendee-processing-v1`; private queue/v2beta trigger in
  vercel.json. Messages contain version/job ID/generation/cursor only.
- 300s function, 360s Mongo lease, 420s visibility/retry; 10 infrastructure deliveries.
  Three attempts per event. Explicit retry creates a fresh dispatch generation and
  preserves completed/skipped events. No timer/background promise/browser executor.
- Global Mongo worker lease serializes separate processing runs. Normal event edits,
  manual refresh and imports still use event revision checks; not a universal maintenance lock.
- Commit per-event result/checkpoint before dispatching continuation; do not acknowledge
  current queue delivery until continuation publish succeeds. Redelivery repairs commit→publish
  crashes without rerunning completed events. Producer acknowledgement cannot overwrite
  early consumer progress. Expired/exhausted transport may need explicit resume dispatch;
  truthful stalled job state is shown, never claimed complete.
- Queue idempotency plus durable state protects duplicate messages. Source histories are
  transactional/idempotent. Legacy badge-derived roster upserts remain the existing sync behavior.
- `syncEventBadges(..., {strict:true})` distinguishes provider failure/missing event from
  no badge links. Completion means sync AND existing plan cascade returned successfully.
  Failed cascade retries the event; partially saved event counts are not falsely called success.
- Cancellation stops remaining events; pre-persist fence catches most mid-fetch cancellations.
  It does not undo writes already committed or interrupt a running transaction/cascade.
  If cancellation races persistence, completed work is retained. Global lease longer than
  function duration assumes the hosting budget is enforced; do not run unbounded custom workers.
- Error output is generic: never persist/log provider credentials/attendee private records.

## API/UI

GET/POST `/api/attendees/jobs`; GET/POST `/api/attendees/jobs/:id`.
READ sees progress; UPDATE runs refresh/retry/cancel (editor Bearer keys remain allowed).
POST JSON `{requestKey, eventIds?}`; same key is stable for ambiguous enqueue.
No public migration enqueue, even for admin. Migration job controls require admin session.
Legacy `/api/events/refresh-all-badges` now uses identical enqueue contract/202 ID; old
count-summary response is intentionally retired. Callers must send JSON requestKey.
Per-event refresh unchanged. Events SettingsMenu removed; all-event control lives in Jobs.
UI polls status only. Close/reopen cannot interrupt server execution. Retry controls also
repair dispatch stalls. Current UI uses event IDs as links (not a separate event-name lookup).

## Migration / recovery

Internal `migration.ts` provides typed BSON logical backup+indexes, immutable manifest,
restoration into separate EMPTY `attendee_rehearsal_*` database and real transactional
history ingestion against that copy. Backup exports private evidence: store encrypted,
access-controlled, outside Git. Logical snapshot is NOT provider PITR or a guarantee of
complete disaster recovery; maintenance write freeze and independent DB/provider backup
are mandatory production prerequisites. Large BSON exports can fail at BSON size limit;
refuse and move to reviewed streaming export before production use, never omit evidence.

1. Separate admin-approved read-only source capture/cohort. Earned `passed:true` only.
2. Capture backup during maintenance freeze; verify hashes and independent recovery receipt.
3. Detect aliases/redirects/dangling refs/source/template blockers. Manifest includes immutable
   sources, event digests and global identity digest. Provider re-read means new manifest.
4. Restore rehearsal DB; ingest small cohort then full cohort; inspect every metric delta,
   one-template equality/manual totals/occurrences vs unique people and quarantines.
   Generic explanations are NOT automatic acceptance of changed totals.
5. Exact-email collision reconciliation remains existing Phase 2 preview/merge/compensation
   service. No new unsafe bulk merge runner. Obtain reviewed production dry-run/recovery
   approval, handle contradictory decisions and compensate only while snapshots unchanged.
   Recreate backup/manifest AFTER identity changes. Non-overlap mergers stay human-reviewed.
6. Reviewed admin workflow `approveMigrationManifest` + `enqueueProcessingJob` with kind
   history-backfill, matching actor/cohort and migrationApprovalId. No UI/API bypass.
   Before production apply install reviewed history unique indexes and validate all-course
   definition keys, privacy, retention, backup size and hosting execution bounds.
7. Worker applies immutable reviewed source snapshots; stale event/identity inputs refuse.
   Repeat apply deduplicates sources/achievements. Ready shadow projection required to finish.
8. Before Phase 6, compare all event/plan/FY/quarter/presenter metrics and review differences.
   No canonical metric authority switch or published snapshot rewrite in Phase 5.

Rollback rehearsal restores original snapshots into a separate empty DB. Actual production
recovery requires write freeze, recovery into replacement DB, audited URI switch and
cross-scope verification. Do not overwrite a running DB or promise automatic split after
newer writes. These operations require separate explicit approval.

## Verified / pending

Replica-set tests cover job checkpoints/leases/retries/cancel/idempotency/auth and migration
backup integrity/restore/parity/stale/immutable-source refusal. Local real CLI broker exercised
SDK publish→private callback→shared sync→continuation with synthetic skills source in a
TEMPORARY app copy. Production Next/Chrome fixture exercises actual UI/CSS/hydration with
mocked API responses; not production auth or hosted proof. Full synthetic 52-event migration
rehearsal is distinct from production migration acceptance. No production access performed.
Hosted delivery, actual production backup/dry-run/apply and required human acceptance remain
pending. See private phase report/status for current executed evidence.
