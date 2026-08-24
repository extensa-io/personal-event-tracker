/**
 * Single source of truth for `event.report.attendees.total`.
 *
 * `total` previously meant three different things depending on which write path
 * ran last (Zoom import wrote raw participants, guest-list import wrote the
 * attendee row count, badge sync wrote the row count only when it materialised
 * attendees from badges). Every write path now routes through resolveAttendeeTotal
 * so the field has one definition.
 *
 * The definition, in priority order:
 *
 *   0. `totalIsManual`                -> the stored value, untouched
 *      An explicit assertion that the figure was hand-entered. Nothing
 *      recomputes it. This exists for legacy events whose attendance predates
 *      any roster, Zoom or badge data — deriving 0 there would assert nobody
 *      attended — and as an override wherever the derived figure is wrong.
 *   1. No attendee roster at all      -> badged attendees
 *      Neither check-in nor Zoom source data exists, so badge earners are the
 *      only evidence of attendance.
 *   2. In-person                      -> attendee row count
 *      The guest-list import skips rows that are not checked in, so a stored row
 *      IS a verified check-in.
 *   3. Virtual with Zoom stats        -> attendees tiered premium or meaningful
 *      i.e. >=50% overlap of the effective window, OR earned a badge (badge
 *      earners are always promoted to premium regardless of Zoom %). Excludes
 *      `low`, who joined for under half the session and earned nothing.
 *   4. Virtual without Zoom stats     -> badged attendees
 *      No attendance signal to measure, so fall back to badge evidence.
 *
 * Note on `low` and missing tiers: a row with no engagement value cannot be
 * distinguished from a genuine `low`, so it does NOT count toward a virtual
 * total. See backfillAttendeeTotals for the normalisation of those rows.
 */

export type EngagementTier = 'premium' | 'meaningful' | 'low' | 'registered';

/** Tiers that count as attendance for a virtual event. */
const ATTENDED_TIERS: ReadonlySet<string> = new Set(['premium', 'meaningful']);

export interface AttendeeTotalInput {
  /** event.location.virtual */
  virtual: boolean;
  /** Whether the event has zoomStats — i.e. a Zoom CSV was imported. */
  hasZoomStats: boolean;
  /** event.eventAttendees (engagement may be absent on legacy rows). */
  eventAttendees: { engagement?: string }[] | undefined;
  /** Distinct attendees who earned >=1 badge (report.attendees.badgedAttendees). */
  badgedAttendees: number;
  /** The currently stored report.attendees.total, returned as-is when manual. */
  currentTotal?: number;
  /** report.attendees.totalIsManual — the figure is hand-entered, do not derive. */
  totalIsManual?: boolean;
}

export function resolveAttendeeTotal(input: AttendeeTotalInput): number {
  // 0. Hand-entered: an explicit assertion always wins over derivation.
  if (input.totalIsManual) return input.currentTotal ?? 0;

  const rows = input.eventAttendees ?? [];

  // 1. No roster: badge earners are the only attendance evidence.
  if (rows.length === 0) return input.badgedAttendees;

  // 2. In-person: stored rows are verified check-ins.
  if (!input.virtual) return rows.length;

  // 3. Virtual with Zoom data: those who actually engaged.
  if (input.hasZoomStats) {
    return rows.filter(r => r.engagement && ATTENDED_TIERS.has(r.engagement)).length;
  }

  // 4. Virtual with no attendance signal.
  return input.badgedAttendees;
}
