# Operational scripts

Only five maintained operational/bootstrap tools remain:

| Command | Purpose | Writes |
|---|---|---|
| `npm run create-api-key -- <name>` | Provision a hashed Bearer API key; securely save the printed token | API keys |
| `npm run indexes -- --dry` | Inspect declared index drift; omit `--dry` to apply, `--prune` explicitly drops extras | Indexes on apply |
| `npm run seed-presenters` | Bootstrap presenter catalog and session references from known names; can reactivate entries | Presenters/session references |
| `npm run snapshot-stats` | Capture stored event/plan metrics for before/after comparisons | Local JSON only |
| `npm run resync-all-events` | Run the shared badge-sync pipeline and plan cascade for all linked events | Events, attendees, plans |

Five scripts total. Treat bootstrap and resync commands as explicit data operations; do not run them as tests against production. Snapshot JSON is a comparison artifact, not a full database backup. Historical snapshots are retained as evidence and must not be mistaken for current values.

Removed tools were hard-coded one-offs, completed legacy migrations, UI/API duplicates, or unsafe/outdated identity and metric repair logic. In particular, the old merge tool lacked transactional ownership transfer and newer attribution reference handling; it is not a supported global identity merge mechanism. The Attendees module will provide reviewed reconciliation and durable refresh jobs.

Deleted historical implementations remain recoverable through Git. No database migration or repair was executed as part of this cleanup.
