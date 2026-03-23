/**
 * Fuzzy matching utilities for linking badge earners to event attendees.
 *
 * Pipeline (in priority order):
 *   1. Exact email match (handled upstream before this is called)
 *   2. Normalized email match  (strip dots before @, remove +alias, lowercase)
 *   3. Cross-email match       (badge earner has multiple emails; try all)
 *   4. Name similarity         (Levenshtein on normalized full name)
 *      ≥85 → auto-merge (add email to attendee record)
 *      60–84 → flag as possibleMatch
 *      <60 → unlinkedEarner
 */

// ─── Email normalisation ──────────────────────────────────────────────────────

export function normalizeEmail(email: string): string {
  const lower = email.toLowerCase().trim();
  const [local, domain] = lower.split('@');
  if (!domain) return lower;
  // Remove +alias suffixes (e.g. user+tag@gmail.com → user@gmail.com)
  const localClean = local.split('+')[0];
  // For gmail: remove dots (john.doe@gmail.com === johndoe@gmail.com)
  const localNoDots = domain === 'gmail.com' ? localClean.replace(/\./g, '') : localClean;
  return `${localNoDots}@${domain}`;
}

// ─── Name normalisation ───────────────────────────────────────────────────────

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents
    .replace(/[^a-z\s]/g, '')        // keep only letters and spaces
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── Levenshtein distance ─────────────────────────────────────────────────────

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

/**
 * Returns a 0–100 similarity score between two name strings.
 * 100 = identical, 0 = completely different.
 */
export function nameSimilarity(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (na === nb) return 100;
  if (!na || !nb) return 0;
  const maxLen = Math.max(na.length, nb.length);
  const dist = levenshtein(na, nb);
  return Math.round((1 - dist / maxLen) * 100);
}

// ─── Match result types ───────────────────────────────────────────────────────

export type MatchConfidence = 'auto' | 'possible' | 'none';

export interface MatchResult {
  confidence: MatchConfidence;
  /** 0–100 similarity score (100 = exact) */
  score: number;
  /** The attendeeId string if a match was found, undefined otherwise */
  attendeeId?: string;
}

// ─── Main matcher ─────────────────────────────────────────────────────────────

export const AUTO_MERGE_THRESHOLD = 85;
export const POSSIBLE_MATCH_THRESHOLD = 60;

/**
 * Given a badge earner (with one or more emails and a name), try to find a
 * matching attendee from the provided lookup maps.
 *
 * @param earnerEmails  All emails associated with the badge earner
 * @param earnerName    Display name of the badge earner
 * @param attendeeIdByNormalizedEmail  Map of normalizedEmail → attendeeId
 * @param attendeeNameById  Map of attendeeId → attendee name (for name fuzzy match)
 * @returns MatchResult
 */
export function findMatch(
  earnerEmails: string[],
  earnerName: string,
  attendeeIdByNormalizedEmail: Map<string, string>,
  attendeeNameById: Map<string, string>,
): MatchResult {
  // ── Step 1: normalized email match ─────────────────────────────────────────
  for (const email of earnerEmails) {
    const normalized = normalizeEmail(email);
    const aid = attendeeIdByNormalizedEmail.get(normalized);
    if (aid) return { confidence: 'auto', score: 100, attendeeId: aid };
  }

  // ── Step 2: name fuzzy match ────────────────────────────────────────────────
  let bestScore = 0;
  let bestAid: string | undefined;

  for (const [aid, attendeeName] of attendeeNameById) {
    const score = nameSimilarity(earnerName, attendeeName);
    if (score > bestScore) {
      bestScore = score;
      bestAid = aid;
    }
  }

  if (bestScore >= AUTO_MERGE_THRESHOLD) {
    return { confidence: 'auto', score: bestScore, attendeeId: bestAid };
  }
  if (bestScore >= POSSIBLE_MATCH_THRESHOLD) {
    return { confidence: 'possible', score: bestScore, attendeeId: bestAid };
  }
  return { confidence: 'none', score: bestScore };
}
