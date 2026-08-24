/**
 * Fuzzy matching utilities for linking badge earners to event attendees.
 *
 * Pipeline (in priority order):
 *   1. Exact email match (handled upstream before this is called)
 *   2. Normalized email match  (strip dots before @, remove +alias, lowercase)
 *   3. Cross-email match       (badge earner has multiple emails; try all)
 *   4. Name similarity         (best of whole-string Levenshtein and token-set)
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
 * Damerau-Levenshtein (optimal string alignment) — Levenshtein plus adjacent
 * transposition as a single edit. Used for per-token comparison because
 * transposed given names are common in registration data ("Jhon" / "John",
 * which plain Levenshtein charges 2 edits for and this charges 1).
 */
function damerauLevenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + cost);
      }
    }
  }
  return dp[m][n];
}

/** 0–1 similarity between two single name tokens. */
function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return 1 - damerauLevenshtein(a, b) / maxLen;
}

/** A token pair below this is not considered the same name component. */
const TOKEN_MATCH_THRESHOLD = 0.7;

/** Token-set scores are capped so a normalised-identical name keeps a clean 100. */
const TOKEN_SET_MAX = 95;

/**
 * Token-set similarity, for names that differ by ADDED components rather than
 * by spelling. Spanish-language names routinely carry two surnames, and people
 * register as "Yuselfy Michel Vanegas Vargas" but claim a badge as
 * "Yuselfy Vanegas". Whole-string Levenshtein scores that 52 because it is
 * charged for every extra character; every token of the shorter name is present
 * in the longer one, which is what actually indicates identity.
 *
 * Coverage is measured against the SHORTER token list, so extra surnames cost
 * nothing. Returns 0 (no opinion) unless both names have >=2 tokens and >=2
 * tokens match, which is what keeps a shared given name alone from scoring:
 * "Jaime Mendoza" vs "Jaime Leal Pardo" matches only `jaime`, so it stays 0
 * here and falls back to the whole-string score.
 */
function tokenSetSimilarity(na: string, nb: string): number {
  const ta = na.split(' ').filter(Boolean);
  const tb = nb.split(' ').filter(Boolean);
  if (ta.length < 2 || tb.length < 2) return 0;

  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const used = new Array(long.length).fill(false);
  let matched = 0;
  let scoreSum = 0;

  // Greedy best-first: each short token claims its closest unused long token.
  for (const token of short) {
    let bestSim = 0;
    let bestIdx = -1;
    for (let i = 0; i < long.length; i++) {
      if (used[i]) continue;
      const sim = tokenSimilarity(token, long[i]);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestSim >= TOKEN_MATCH_THRESHOLD) {
      used[bestIdx] = true;
      matched++;
      scoreSum += bestSim;
    }
  }

  if (matched < 2) return 0;
  return Math.min(TOKEN_SET_MAX, Math.round((scoreSum / short.length) * 100));
}

/**
 * Returns a 0–100 similarity score between two name strings.
 * 100 = identical, 0 = completely different.
 *
 * Takes the better of whole-string and token-set similarity, so this can only
 * raise a score relative to the old whole-string-only behaviour — no pair that
 * previously matched stops matching.
 */
export function nameSimilarity(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (na === nb) return 100;
  if (!na || !nb) return 0;
  const maxLen = Math.max(na.length, nb.length);
  const wholeString = Math.round((1 - levenshtein(na, nb) / maxLen) * 100);
  return Math.max(wholeString, tokenSetSimilarity(na, nb));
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
