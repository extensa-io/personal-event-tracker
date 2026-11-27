# Personal Event Tracker — agent instructions

A Next.js application for managing technical events, sessions, attendees, skill badges, enablement plans, and reporting. This file is the canonical source of project guidance; `CLAUDE.md` points here.

## Before changing code

- Check `git status` first and preserve unrelated work.
- Follow the current implementation; do not assume repository notes or older comments are current. Verify behavior in source and tests.
- For phased Attendees work, read the local `docs/plans/attendees/HANDOFF.md`, `README.md`, `STATUS.md`, `plan.md`, and the selected phase spec. These files are deliberately gitignored. Resume the current phase and get scoped approval before coding; one phase per cycle. Human acceptance, verification, completion report, and article capture are required before advancing unless the user explicitly waives a named gate.
- Do not force-add private planning or audit material under `docs/plans/`.
- Before editing Next.js application code, read the relevant installed guide in `node_modules/next/dist/docs/`. This project uses Next.js 16; conventions differ from older versions.

## Domain invariants

### Data hierarchy and propagation

`Session → Event → Enablement Plan`.

- Sessions hold badge links; events aggregate session, roster, survey, and badge data; plans group events.
- Changes that affect event badge data must use `src/lib/badgeSync.ts`, not duplicate sync logic. Event changes/imports must preserve the existing plan-recalculation cascade.
- Distinguish event attendance from badge-link usage. Using a shared badge link does not prove that someone attended.

### Metrics

- Priority: badged attendees, total badges, NPS, CSAT, better-equipped score, reviews.
- `event.report.attendees.totalBadges`: badges from the filtered earner list, including earners not confirmed on the event roster. MongoDB staff are excluded.
- `badgedAttendees`: confirmed event attendees who earned at least one badge.
- `badgesByAttendees`: distinct badges attributed to confirmed attendees.
- Session-level `badge.totalEarned` remains the raw skills-platform count and may differ from event-level totals.
- Resolve attendee totals only through `resolveAttendeeTotal` in `src/lib/attendeeTotals.ts`. Manual `totalIsManual` wins; otherwise the function selects the existing source-specific derivation. Never set `report.attendees.total` directly in a write path.
- Deduplicate attendee references before counting. Preserve virtual engagement tiers, manual totals, and event-scoped badge-earner assignments.

### Identity and badge attribution

- The global `attendees` collection is the current attendee profile store; event roster/earner/assignment fields are legacy embedded records and projections.
- A confirmed identity is not the same as confirmed event attendance. Keep global identity decisions separate from event-local attendance and badge attribution decisions.
- Existing fuzzy matching in event badge sync is legacy behavior. Do not extend it into new global identity features or revive retired merge scripts. The Attendees module is being built phase-by-phase; follow its current accepted spec for future identity rules. Production merges/migrations require separate explicit approval and reviewed dry-run/recovery safeguards.
- For skills deliveries, `passed: true` is the confirmed earned-badge predicate. Failed or in-progress attempts are not earned badges. Do not add assessment-attempt history unless separately requested.
- Public reports must not expose attendee email addresses or full surnames. Approved quote attribution is first name plus uppercase surname initial; company name is permitted.

### Imports and catalog data

- Guest-list attendee CSV handling goes through `src/lib/attendee-mapping.ts`. AI may map columns and attendance signals; parsing and database writes remain deterministic. Skip non-checked-in rows when a check-in column exists; when absent, import each row as an attendee.
- `presenters` is the source of truth for presenter names. `PresenterName` enum is only a seed list; `PresenterRole` remains canonical. Presenter role on a session is a snapshot that can be overridden.
- `normalizePresenter` in `src/lib/report-scope-parse.ts` receives valid names from `findPresenterNames`; keep it pure and DB-backed.

## Architecture and important paths

- `src/app/`: Next.js App Router pages and API routes.
- `src/components/`: React UI.
- `src/lib/`: shared business logic, auth, DB, badge sync, and server actions.
- `src/server/models/`: TypeScript document interfaces (`I` prefix).
- `src/server/repositories/`: MongoDB access and persistence.
- `src/scripts/`: the five maintained operational/bootstrap scripts; see `src/scripts/README.md` before running any.
- Attendees UI: `/attendees`, `/attendees/[id]`; currently read-only. Search/API: `src/lib/attendeeSearch.ts`, `src/server/repositories/attendeeDirectoryRepository.ts`, `src/app/api/attendees/route.ts`.

Use MongoDB `ObjectId` for document references. Keep business rules in shared library/repository code rather than duplicating logic in routes or UI.

## Auth and privacy

- Web pages use the active NextAuth session. API routes generally use `withAuthorization` and `Permissions`; verify each route’s actual policy rather than assuming all APIs have identical authentication.
- Bearer API keys have editor permissions under the current authorization helper; do not grant admin-only identity operations to API keys by accident.
- Do not log or expose credentials, attendee emails, private audit files, or production source data. Keep local/private planning artifacts out of commits.

## Development and verification

```bash
npm run dev
npm test
npx tsc --noEmit
npm run lint
npm run build
```

Tests live in `tests/` and use Vitest with MongoDB Memory Server. Run the relevant focused tests while iterating, then all applicable checks before completion. Do not skip or mask failing tests. Zoom tests use self-contained generated QoS inputs; do not restore private CSV fixtures.

Operational commands can mutate data or indexes. Read `src/scripts/README.md` and the script before execution. In particular, `npm run resync-all-events` writes events, attendees, and plans; `npm run indexes` applies indexes unless run with `--dry` (and `--prune` explicitly drops extras). Never run production operations without explicit user approval.

## Next.js-managed guidance

The block below is maintained by `next dev`; retain it so the installed Next.js version can update it.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
