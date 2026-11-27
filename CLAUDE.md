# Personal Event Tracker

A web application for tracking technical presentations and events.

## Project Overview

This app helps manage and track technical presentations at events (in-person and virtual), including:
- **Sessions**: Individual talks, source of truth for badge data
- **Events**: One or more sessions; has attendees, satisfaction scores
- **Enablement Plans**: Groups of events; aggregates unique attendees and scores
- **Skill Badges**: Earned by attendees during sessions via a custom link (primary metric)
- **Metrics**: NPS, CSAT, betterEquipped scores, individual reviews

## Data Hierarchy & Source of Truth

```
Session → Event → Enablement Plan
```

- **Sessions** are the source of truth for badges. Each session may have one or more badge links pointing to the skills platform. Badge earners are fetched from that platform.
- **Events** aggregate session badge data. An event can be in-person or virtual. Attendees may not attend all sessions. An attendee who earns ≥1 badge at an event is a **badged attendee**.
- **Enablement Plans** group events. Plan stats aggregate unique attendees across events (a person attending multiple events in the same plan counts once).

### Bubble-up Rule
Any data change propagates upward automatically:
- Session badge link changed → badge refresh runs on parent event → plan is recalculated
- Attendees imported → event counts updated → plan recalculated
- Event edited → plan recalculated

## Primary Metrics (Priority Order)

1. **Badged Attendees** — confirmed attendees who earned ≥1 badge
2. **Total Badges** — all badges earned from the session link (includes post-event earners who used the shared link but were not attendees)
3. **NPS Score**
4. **CSAT Score**
5. **Better Equipped**
6. **Reviews**

## Badge Count Fields (on `event.report.attendees`)

| Field | Meaning |
|---|---|
| `totalBadges` | All badges from skills DB link — includes post-event earners |
| `badgedAttendees` | Attendees (checked-in or Zoom) who earned ≥1 badge |
| `badgesByAttendees` | Count of badges earned only by confirmed attendees |

`totalBadges` is derived from the filtered badge-earner list, so MongoDB staff are excluded and the invariant `totalBadges === badgesByAttendees + outside earners' badges` holds. Session-level `badge.totalEarned` keeps the skills platform's raw unfiltered count, so the two can differ by the number of staff badges.

## Attendee Total (`report.attendees.total`)

One definition, resolved by `resolveAttendeeTotal` in `src/lib/attendeeTotals.ts`. Every write path (both import-attendees branches and `badgeSync`) goes through it — do not set `total` directly.

| Case | `total` |
|---|---|
| `totalIsManual` is set | The stored value, untouched — nothing recomputes it |
| No attendee roster | Badged attendees |
| In-person | Attendee row count — non-checked-in rows are skipped at import, so a stored row is a verified check-in |
| Virtual with `zoomStats` | Attendees tiered `premium` or `meaningful` (≥50% overlap, or promoted for earning a badge). Excludes `low` |
| Virtual without `zoomStats` | Badged attendees |

Set `report.attendees.totalIsManual` to pin a hand-entered figure — for events whose attendance predates any roster, Zoom or badge data, or wherever the derived number is wrong. It takes priority over every source, so an event with a full roster can still carry an asserted total.

Rows with no `engagement` value are indistinguishable from `low` and do not count toward a virtual total. Legacy rows have been normalised; reimport the original Zoom CSV when tiers need correcting.

## Engagement Tiers

| Context | Premium | Meaningful | Low |
|---|---|---|---|
| Virtual (Zoom) | ≥66% overlap OR (≥50% + stayed to end) OR earned badge | ≥50% overlap, no badge | <50% overlap, no badge |
| In-person | Checked in AND earned ≥1 badge | Checked in, no badge | — |

Badge earners in virtual events are always promoted to premium, regardless of Zoom participation %.

## Attendee Fuzzy Matching

When badge earners can't be matched to attendees by exact email, a fuzzy pipeline runs:
1. Normalized email match (strip dots, remove +alias, lowercase)
2. Name similarity — the better of whole-string Levenshtein and token-set matching. Token-set compares name components against the shorter name, so an added middle name or second surname costs nothing ("Yuselfy Vanegas" vs "Yuselfy Michel Vanegas Vargas" scores 95, not 52). It requires ≥2 tokens on both sides and ≥2 matching tokens, so a shared given name alone never matches.
   - ≥85% → auto-merge (earner's email added to attendee record)
   - 60–84% → stored as `event.possibleMatches` for manual review
   - <60% → stored as `event.unlinkedEarners` (counted in `totalBadges` but not `badgedAttendees`)

## Tech Stack

- **Frontend**: React 19, Next.js 15 (App Router)
- **Styling**: Tailwind CSS, Framer Motion
- **Backend**: Next.js API Routes (TypeScript)
- **Database**: MongoDB Atlas (`personal-event-tracker`)
- **Skills DB**: Separate MongoDB instance for badge/delivery data
- **Auth**: Session-based (NextAuth) + API key (Bearer tokens, SHA-256 hashed)

## Project Structure

```
src/
├── app/
│   └── api/
│       ├── events/
│       │   ├── route.ts                       # GET all, POST
│       │   └── [id]/
│       │       ├── route.ts                   # GET, PUT (cascades to plans), DELETE
│       │       ├── sessions/
│       │       │   └── [sessionId]/
│       │       │       └── route.ts           # GET, PUT (triggers badge sync), DELETE
│       │       ├── import-attendees/route.ts  # Zoom CSV (deterministic) + AI-mapped guest list; two-phase preview/confirm
│       │       ├── refresh-badges/route.ts    # Manual badge sync trigger
│       │       └── import-survey/route.ts     # Qualtrics CSV → NPS/CSAT/reviews
│       └── plans/
│           └── [id]/report/route.ts           # HTML plan report
├── lib/
│   ├── badgeSync.ts                           # Shared badge-sync pipeline (called everywhere)
│   ├── fuzzyMatch.ts                          # Levenshtein + email normalisation
│   ├── attendee-mapping.ts                     # Robust CSV parser + AI column-mapping for guest-list import
│   ├── plans.ts                               # Plan CRUD + recalculatePlanAttendees
│   ├── stats.ts                               # Aggregated event stats by FY/quarter
│   ├── actions/events.ts                      # Server actions (create/update event)
│   ├── db.ts                                  # MongoDB connection
│   └── auth.ts                                # Auth utilities
├── server/
│   ├── models/
│   │   ├── event.ts                           # IEvent, IZoomStats, IPossibleMatch, IUnlinkedEarner
│   │   ├── session.ts                         # ISession
│   │   ├── enablementPlan.ts                  # IEnablementPlan, IPlanAttendee, IPlanStats
│   │   ├── attendee.ts                        # IAttendee (global, deduped by email)
│   │   ├── presentation.ts                    # IPresentation (soft-delete)
│   │   └── presenter.ts                       # IPresenter (soft-delete, name + default role)
│   └── repositories/
│       ├── eventRepository.ts
│       ├── sessionRepository.ts
│       ├── presenterRepository.ts             # Presenter catalog CRUD + findPresenterNames
│       ├── attendeeRepository.ts              # Upsert, engagement recalc, badge overlap
│       └── skillsRepository.ts               # Query skills platform for badge stats
└── scripts/
    ├── snapshotStats.ts                       # Pre/post migration stats capture
    └── indexes.ts                             # Declarative DB index management
```

## API Endpoints

All endpoints require `Authorization: Bearer <api_key>` header (or active session).

### Events
- `GET /api/events` — List all events
- `POST /api/events` — Create event
- `GET /api/events/:id` — Get event
- `PUT /api/events/:id` — Update event (always cascades to plans)
- `DELETE /api/events/:id` — Delete event

### Sessions
- `GET /api/events/:id/sessions` — List sessions
- `PUT /api/events/:id/sessions/:sessionId` — Update session (auto-triggers badge sync + plan cascade)
- `DELETE /api/events/:id/sessions/:sessionId` — Delete session (same cascade)

### Event Actions
- `POST /api/events/:id/import-attendees` — Import Zoom CSV or guest list CSV. Two-phase: a call without `mapping`/`confirm` returns a preview (AI column mapping for guest lists, computed engagement for Zoom) without writing; a second call with the confirmed `mapping` (guest list) or `confirm: true` (Zoom) commits and cascades to plans
- `POST /api/events/:id/refresh-badges` — Re-fetch badge data from skills platform
- `POST /api/events/:id/import-survey` — Parse Qualtrics CSV → NPS/CSAT/reviews

### Presenters
- `GET /api/presenters` — List active presenters
- `POST /api/presenters` — Create presenter (`{ name, role }`); 409 if the name exists
- `GET|PUT|DELETE /api/presenters/:id` — Get, update (name + role), soft-delete

### Plans
- `GET /api/plans/:id/report` — Render HTML plan report

## MongoDB Collections

| Collection | Purpose |
|---|---|
| `events` | Event documents with embedded sessions |
| `attendees` | Global attendee profiles (deduped by email) |
| `enablementPlans` | Plans grouping events |
| `presentations` | Global presentation catalog (soft-delete) |
| `presenters` | Global presenter catalog, name + default role (soft-delete) |
| `reports` | Standalone quarterly reports |
| `users` | Auth users |

## Attendees Module — Phased Build Handoff

The proposed global Attendees module is planned locally in `docs/plans/attendees/` (deliberately gitignored). When asked to build the next phase, use the `phase-build` skill and first read `HANDOFF.md`, `README.md`, `STATUS.md`, `plan.md`, and the selected phase spec there. Phase 0 is not yet approved; propose its scoped plan and wait for approval. One phase per cycle. Full applicable automated verification and explicit human acceptance are required before advancement unless the user explicitly overrides a named gate. Save completion reports and update the status ledger.

An interim email-conflict UI is shelved as a reference patch in that folder; do not deploy it standalone. Current test baseline has missing private Zoom CSV fixtures—see HANDOFF.md. Do not skip failing fixture tests or claim a fully verified phase.

## Development Commands

```bash
npm run dev              # Start development server
npm run build            # Production build
npm run start            # Start production server
npm run lint             # Run ESLint
npm test                 # Run tests
npm run test:watch       # Run tests in watch mode
npm run create-api-key   # Create a new API key
npm run seed-presenters  # Seed `presenters` from enum + existing sessions, link sessions by _id
npm run snapshot-stats   # Capture current DB stats (pre/post migration comparison)
npm run indexes          # Sync DB indexes to the declared set in src/scripts/indexes.ts
npm run resync-all-events   # Re-run badgeSync on every event with a badge link
```

## Testing

Tests are in `/tests` using Vitest with MongoDB Memory Server.

**Pre-push hook**: Tests run automatically before any push to `main`.

## Environment Variables (Required)

```
MONGODB_URI=     # MongoDB Atlas connection string (personal-event-tracker DB)
```

## Conventions

- TypeScript strict mode
- Models prefixed with `I` (e.g., `IEvent`, `ISession`)
- API routes in `src/app/api/`
- Shared business logic in `src/lib/`
- Data layer in `src/server/repositories/`
- Use MongoDB ObjectId for document references
- Badge sync always goes through `src/lib/badgeSync.ts` — do not duplicate logic
- The `presenters` collection is the source of truth for presenter names, not the `PresenterName` enum. The enum survives only as the seed list for `src/scripts/seedPresenters.ts`; `PresenterRole` is still the canonical role set. New presenters can be added on the fly from the event form ("Other (add new)…" in `PresenterPicker`), mirroring `PresentationPicker`. A presenter carries a default role that prefills the session role select; the session keeps its own role snapshot so it can be overridden.
- `normalizePresenter` in `src/lib/report-scope-parse.ts` takes the valid presenter names as an argument (from `findPresenterNames`) so it stays pure and DB-backed.
- Guest-list attendee CSV parsing goes through `src/lib/attendee-mapping.ts`. The AI only decides the column mapping (and the attendance signal); row parsing and DB writes stay deterministic. Non-checked-in rows are skipped; when a file has no check-in column, every row is imported as an attendee

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
