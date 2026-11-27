# Reviewed historical source identity

Admin session only; source-preview/source-confirm operations require explicit preview and
reason. `confirmed-person` selects one active profile for one immutable delivery identity;
no alias transfer or attendance assertion. Separately approved ingestion consumes that
source-scoped decision and creates deduplicated global achievements only. `shared-mailbox`,
`reassigned-mailbox`, `insufficient-evidence` quarantine the observation from current alias
ownership inference; no assessed attempt history is introduced. Exact observed input digest
prevents changing names/accounts/email under an accepted decision. Global ownership remains
separate from event badge attribution. Prior confirmed ownership cannot be replaced by this
workflow; reviewed recovery/migration with downstream source/achievement impact is required.

Actions do not auto-merge names or move active mailbox ownership. Source owner changes are
transactional with source/profile claims; repeated confirmation idempotent, stale previews
refused. Source records retain private original observations and decisions are auditable.
No production migration/ingestion/index operation was run.

Private AI gate additionally checks actual TTL indexes before accepting evidence. Docker
MongoDB 8 fixture verified jobs/budgets expired rows physically deleted with TTL index
expireAfterSeconds 0, while active rows survived. Production TTL indexes remain unapplied.
Private provider retention/access policy still requires user approval, not implied by synthetic
smoke success. Hosted Queues registration/OIDC, browser/accuracy/human sample acceptance
remain unverified; no phase-completion claim.
