# Queue-backed advisory comparison

Phase 4 only. This is NOT the Phase 5 badge-refresh/migration worker.

## Defaults / rollout

- `ATTENDEE_REVIEW_AI_ENABLED=true` enables synthetic jobs and worker execution.
- `ATTENDEE_REVIEW_AI_PRIVATE_EVIDENCE=approved` is additionally required for private
  source names/domain/context. Leave unset until explicit privacy/environment approval.
- Neither flag was changed locally or on Vercel this run.
- `ANTHROPIC_API_KEY` uses the existing provider; no credentials in queue messages/logs.
- `vercel.json` declares a private `queue/v2beta` consumer, maxConcurrency 2,
  maxDeliveries 5, 90s retry, 60s function budget. Needs a separately authorized deployment
  to verify actual private trigger registration. `next build` alone does not prove it.
- Local queue authentication requires OIDC credentials. Do NOT overwrite existing
  `.env.local` with `vercel env pull`; if authorized, pull into a separate gitignored file.
- Local broker SDK publish/callback verified in an isolated temporary project/memory DB.
  Hosted transport/private deployment registration remains unperformed; no remote messages sent.

## Behavior / limits

Session editors/admins enqueue via review API. Optional synthetic flag uses built-in fake
names/domains; callers cannot supply arbitrary evidence. Private requests resolve current
case fingerprints server-side. Queue contains only schema version and opaque job ID.
MongoDB holds minimized evidence, model/prompt/candidate versions and bounded job state.
Stable job _id supplies request-key uniqueness without relying on unapplied indexes.
Dispatch failure is explicit; retry SAME key handles ambiguous acceptance. Consumer may
run before producer acknowledgement; producer does not overwrite running/completed state.

Lease claims and hourly quota reservations are transactional: at most 5 calls/actor/hour,
20 globally/hour, each with <=2400 output tokens, bounded <=12 candidates/evidence input,
20s provider timeout/25s abort, no SDK retries. Crash recovery costs another reservation;
at most 3 attempts/job. These are token/call limits, NOT a precise dollar budget. Configure
Vercel/provider billing alerts before enablement. A known provider/validation failure is
terminal, falls back to human evidence, no automatic model retry. Queue infrastructure/DB
failure retries bounded by trigger. Expired/stale/disabled jobs refuse provider processing.
No merge/ownership/attendance/metric mutation function is called by the consumer.

## Retention / privacy

Job TTL 24h; status refuses expired jobs. Queue reference TTL 1h. TTL indexes declared
in `src/scripts/indexes.ts` for jobs and quota buckets but NOT applied. Physical deletion
is NOT guaranteed before approved index installation; this is an enablement gate.
No private evidence processed live. AI output is advisory, validated for every candidate,
allowed evidence citations, no mutation fields/full email/IDs; plain text rendering.
Source names/domains remain private data, not anonymized. Provider retention policy must
be explicitly approved before private mode. Reject/dismiss in UI is local only; durable
suggestion-feedback audit remains pending. Source candidate mapping uses c1/c2 labels;
full profile-linked suggestion UX remains unfinished.

## Verified

12 memory-replica tests cover disabled/private gating, opaque publish, idempotency,
ambiguous dispatch, early delivery, leases/crash recovery, terminal failure, invalid output,
stale input, quotas, expiration and forged payloads. Provider synthetic-only smoke validated
2 suggestions (name-only insufficient evidence, unrelated alternative different-person).
Not universal accuracy proof or a hosted queue/deployment smoke test. Subsequent isolated
local Vercel CLI broker smoke verified actual SDK publish and callback (provider intentionally
unavailable, terminal fallback/attempts 1); domain collections all untouched. Temporary
webpack dev used due Turbopack/symlink-root failures. No OIDC or hosted delivery verified. Full tests 339/33 files,
typecheck/lint/build/diff PASS on 2026-11-27.

Dependency overrides narrowly patch queue minimatch and OIDC cli-config audit findings;
queue/OIDC advisories absent after install. Repository still has 24 other audit findings
(9 high/14 moderate/1 low), not hidden or automatically fixed. Production OIDC/transport
compatibility of the overrides must be checked in the controlled queue smoke test.
