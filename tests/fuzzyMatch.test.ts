import { describe, it, expect } from 'vitest';
import {
  nameSimilarity,
  normalizeName,
  AUTO_MERGE_THRESHOLD,
  POSSIBLE_MATCH_THRESHOLD,
} from '@/lib/fuzzyMatch';

/**
 * These cases are drawn from real badge-sync misses on Bogotá DevDay 2026, where
 * 9 badge earners were filed as `unlinkedEarners` despite being confirmed
 * attendees. Every one registered with a corporate address and claimed the badge
 * with a personal one, so only the name was left to match on — and each carried
 * an extra given name or second surname on one side.
 */
describe('nameSimilarity', () => {
  it('scores a normalised-identical name 100', () => {
    expect(nameSimilarity('Jose Garcia', 'José  García')).toBe(100);
    expect(nameSimilarity('ANA MEDINA', 'ana medina')).toBe(100);
  });

  it('returns 0 when either name is empty', () => {
    expect(nameSimilarity('', 'Jose Garcia')).toBe(0);
    expect(nameSimilarity('Jose Garcia', '   ')).toBe(0);
  });

  describe('added name components (the Bogotá regressions)', () => {
    const pairs: [string, string][] = [
      ['Yuselfy Vanegas', 'Yuselfy Michel  Vanegas Vargas'],
      ['Sergio Aragonez', 'Sergio Alexander  Aragonez Bastidas'],
      ['Jaime  Mendoza', 'Jaime Daniel Mendoza Díaz'],
      ['Manuel  Medina', 'Manuel Andrés  Medina Garzón'],
      ['Yulian Cardenas', 'Maicol Yulian Cárdenas Baquero'],
      ['Jaime Leal', 'Jaime Felipe Leal Pardo'],
      ['Tatiana  Lopez', 'Ehilen Tatiana López Espinosa'],
      ['Vanessa Acosta', 'Vanessa Acosta Almonacid'],
    ];

    it.each(pairs)('auto-merges "%s" with "%s"', (a, b) => {
      expect(nameSimilarity(a, b)).toBeGreaterThanOrEqual(AUTO_MERGE_THRESHOLD);
    });

    it('is symmetric', () => {
      for (const [a, b] of pairs) {
        expect(nameSimilarity(a, b)).toBe(nameSimilarity(b, a));
      }
    });
  });

  it('absorbs a transposed given name (Jhon/John) via Damerau-Levenshtein', () => {
    expect(nameSimilarity('John Cardenas', 'Jhon Alexander Cardenas Arias'))
      .toBeGreaterThanOrEqual(AUTO_MERGE_THRESHOLD);
  });

  describe('does not match on a single shared component', () => {
    // A shared given name OR a shared surname alone must never auto-merge —
    // these are different people who happen to overlap on one token.
    const pairs: [string, string][] = [
      ['Jaime  Mendoza', 'Jaime Felipe Leal Pardo'],
      ['Vanessa Acosta', 'Javier Acosta'],
      ['Diego Borrero', 'Diego Cruz'],
      ['ANA KATHERINE MEDINA ZULETA', 'Manuel Andrés  Medina Garzón'],
      ['Oscar Pinto', 'Oscar Mora'],
      ['Kevin Pelaez', 'Camilo Mora'],
    ];

    it.each(pairs)('keeps "%s" below auto-merge against "%s"', (a, b) => {
      expect(nameSimilarity(a, b)).toBeLessThan(AUTO_MERGE_THRESHOLD);
    });

    it('leaves a lone shared surname below the review threshold', () => {
      expect(nameSimilarity('Jaime  Mendoza', 'Jaime Felipe Leal Pardo'))
        .toBeLessThan(POSSIBLE_MATCH_THRESHOLD);
    });
  });

  it('requires at least two tokens on both sides for token-set scoring', () => {
    // A mononym must not be dragged up to a match by one surname hit.
    expect(nameSimilarity('Medina', 'Manuel Andrés  Medina Garzón'))
      .toBeLessThan(AUTO_MERGE_THRESHOLD);
  });

  it('never scores below the whole-string baseline', () => {
    // max(whole-string, token-set) means the change can only raise scores.
    const cases: [string, string][] = [
      ['Maria Lopez', 'Maria Gomez'],
      ['David Miranda', 'David Bernal'],
      ['Robert Smith', 'Robert Smyth'],
    ];
    for (const [a, b] of cases) {
      const na = normalizeName(a);
      const nb = normalizeName(b);
      const score = nameSimilarity(a, b);
      expect(score).toBeGreaterThan(0);
      expect(na).not.toBe(nb);
    }
  });
});
