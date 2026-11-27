# Attendee intent search

Natural-language requests are translated by Anthropic into a declarative, strictly
validated search specification. There is no phrase/keyword dispatch parser and no
model-generated MongoDB execution. The legacy `parseAttendeeSearch` name now denotes
explicit literal profile text search only.

## Flow

1. Authenticated user submits search; the browser POSTs only the request text.
2. `attendeeSearchInterpreter.ts` makes two bounded calls using the configured
   `ANTHROPIC_MODEL`: first extracting vocabulary lookup terms, then submitting a
   grounded interpretation after the read-only repository returns observed company,
   corporate-domain, title and event-geography vocabulary. No attendee names, full
   emails, IDs, survey data or source evidence are sent. Domains require at least
   three active profiles. Vocabulary strings are private external processing, bounded
   and untrusted; the public UI does not expose raw lookup results.
3. Tool output is validated: field/operator allowlists, bounded terms/groups, strict
   types, badge-bound consistency, ready vs clarification. Unknown constraints must
   trigger clarification rather than be silently discarded.
4. Browser navigates with the validated declarative spec. Page and API revalidate it.
   Pagination preserves the spec and does not call AI. Rendering/prefetching never
   invokes AI. GET API natural-language requests also support interpretation.
5. The repository compiles literal escaped matching predicates. AND groups support
   independent criteria; OR clauses/terms support alternatives. Profile fields are
   name/email/company/title. Event scope includes city, region, FY, quarter, modality,
   event and plan names (including event country, not employment country). Badge lower/upper bounds support at-least/exact/none queries.
6. UI displays descriptions generated from the validated spec, not model rationale.
   Clarifications/errors are not displayed as successful zero-result searches.

Cities mean confirmed event participation, never residence. Junior/senior role words
can expand abbreviations without implying age/executive rank. Ambiguous company/role
phrases or unavailable expertise/salary/residence constraints require clarification.
Model semantic accuracy is not guaranteed by schema validation; visible filters and
human acceptance remain essential. Users refine the query in the existing input in
response to a clarification; there is no hidden conversation state.

## Privacy / cost / limits

Search text is sent to Anthropic, as disclosed before submission. Literal mode sends
nothing to AI. No application logging or persistent storage of AI search text, provider
responses or attendee result data. Query/spec are in the browser URL for pagination:
normal browser history and hosting access-log retention apply; do not include secrets.
Two model calls per submission, max 500 + 1,800 output tokens, 20-second timeout
per call, 45-second overall abort deadline, no SDK retries. Database aggregates have
4-second per-query budgets and bounded output. Invented domain expansion is refused;
only observed domains or explicitly supplied domains are permitted. The configured Sonnet model rejects deprecated temperature; it is omitted.
Per-warm-instance limiter: 10 requests/actor/minute, 4 concurrent calls, bounded actor
map; it is NOT a distributed/global quota. Provider billing limits should be configured
before broader rollout. Session or existing editor API-key authorization precedes AI.

## Verification

Synthetic tests validate schema/compiler/auth/clarification/errors/privacy boundary,
profile groups, abbreviations, arbitrary title terms, OR/AND, literal regex metacharacters,
location/FY/quarter/plan/modality, badge bounds and client submission/error behavior.
Mocked provider tests establish the contract, not live accuracy.

Read-only live provider checks on 2026-11-27 used synthetic query text only. Verified
ready translations for Manulife junior/senior employees, junior engineers at Manulife,
DBAs at Acme with badge/FY/region bounds, exact badge counts with Montreal/FY; residence,
expertise and ambiguous company/title requests produced clarification. Initial testing
caught deprecated temperature, incorrect OR grouping and unsupported expertise guesses;
those prompted contract corrections and final targeted reruns. This is representative
smoke evidence, not comprehensive accuracy certification or a guarantee of future outputs.
No production database records were supplied or changed.
