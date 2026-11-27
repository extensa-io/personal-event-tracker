# Identity reviews — Phase 4 partial implementation

`/attendees/reviews` and `/api/attendees/reviews` expose private, authenticated evidence.
Queue discovery is read-only; preview POST persists a private record, confirmation writes
an audited decision. Do not exercise confirmation against production without approval.

## Decision boundaries

- Admin **session** only: same-person consolidation and global different-people rejection.
- Editor/admin session: existing-roster event badge attribution, off-roster null assignment,
  defer. Bearer keys remain permitted for reads but cannot write review decisions.
- Preview never preselects profiles. Confirmation requires actor, input digest, revision,
  explicit reason and idempotency key. A preview is not approval.
- Global merges delegate to the existing transactional reconciler; source IDs retain
  provenance and resolve through redirects. Full event/plan impact is digested and rechecked.
  Rejections and merges claim candidate records to serialize concurrent decisions.
- Any profile with a durable rejection is conservatively blocked from later consolidation
  until reviewed rejection-reference migration exists. Shared/reassigned alias exceptions
  are not silently resolved. Rejection of a current observed alias owner is refused.
- Event-only decisions do not transfer aliases, create confirmed attendance, delete
  imported roster evidence, or change global achievements.
- Post-transaction event/plan recalculation uses `badgeSync.ts`. Failure is reported as
  decision saved/projections failed; retry the **same** confirmation to repair its cascade.
  Durable scheduling of that repair remains Phase 5 infrastructure, not background execution.

## Discovery and compatibility

Bounded discovery currently scans up to 1,000 events/20,000 profiles with DB query budgets;
exceeding limits fails explicitly. This is not an indexed scalable discovery worker.
Suggestions: normalized name equality, >=2 shared name tokens, observed email ownership,
explicit legacy candidates. Names/domains do not establish identity. Explicit competing
owners survive suggestion caps; common-name buckets are chunked so every profile appears.
Queued decisions only suppress the exact source snapshot; event assignments remain resolved
across refresh. Historic blocked conflict evidence remains available after missing provider rows.

Badge sync no longer adds uncertain aliases from legacy name/dot/+ similarity; it retains
candidate detection as review evidence. Legacy global approve requests return 409 directing
clients to reviews; event attribution assignments remain compatible. Event repository writes
increment the review revision; badge sync checks revisions before persistence. This does not
replace the separately gated Phase 6 authority cutover.

## AI / remaining scope

`reviewAnalysis.ts` contains minimized, versioned evidence construction and fail-closed
suggestion/citation validation. It makes **no provider call**. No full emails/local parts,
profile/event IDs, survey/QoS or company/title fields enter its proposed evidence envelope.
Source names/domain context remain private and require an approved external-processing
policy. No external identity evidence was sent this run.

Analysis endpoint returns 503 because durable dispatch/project access/costs are unverified.
No queue SDK or executor is configured; a MongoDB row/background promise is not a worker.
AI dispatch, distributed rate/cost enforcement, retention policy/execution, live labeled
accuracy evaluation, evidence/contradiction UI and incorrect-suggestion rejection remain
unfinished. Source-history-only unresolved identities and shared-mailbox exception workflows
also require further coverage; current discovery covers legacy event queues and profile names.

No automatic score-bucket approval or batch merge action exists. Single decisions explicitly
select all displayed profiles to merge. Multi-case batch approvals remain pending implementation
and tests. Unavailable AI is a safe fallback, **not** phase completion or a gate waiver.

Index declarations are in `src/scripts/indexes.ts`; none were applied. Production migration,
refresh jobs and canonical metric authority remain separately gated.
