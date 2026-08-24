import { describe, it, expect } from 'vitest';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';

const rows = (...tiers: (string | undefined)[]) => tiers.map(engagement => ({ engagement }));

describe('resolveAttendeeTotal', () => {
  describe('no roster', () => {
    it('falls back to badged attendees regardless of type', () => {
      for (const virtual of [true, false]) {
        expect(
          resolveAttendeeTotal({ virtual, hasZoomStats: false, eventAttendees: [], badgedAttendees: 7 })
        ).toBe(7);
      }
    });

    it('ignores the stored total when the figure is not marked manual', () => {
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: false,
          eventAttendees: [],
          badgedAttendees: 4,
          currentTotal: 86,
        })
      ).toBe(4);
    });

    it('returns 0 when nothing is derivable and nothing is asserted', () => {
      expect(
        resolveAttendeeTotal({ virtual: true, hasZoomStats: false, eventAttendees: [], badgedAttendees: 0 })
      ).toBe(0);
    });
  });

  describe('totalIsManual', () => {
    it('returns the stored value untouched when no data exists to derive from', () => {
      // Legacy events recorded before any roster, Zoom or badge data existed.
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: false,
          eventAttendees: [],
          badgedAttendees: 0,
          currentTotal: 86,
          totalIsManual: true,
        })
      ).toBe(86);
    });

    it('overrides every derivable source, including a full check-in roster', () => {
      expect(
        resolveAttendeeTotal({
          virtual: false,
          hasZoomStats: false,
          eventAttendees: rows('premium', 'premium', 'premium'),
          badgedAttendees: 3,
          currentTotal: 40,
          totalIsManual: true,
        })
      ).toBe(40);
    });

    it('overrides Zoom tiers on a virtual event', () => {
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: true,
          eventAttendees: rows('premium', 'low', 'low'),
          badgedAttendees: 1,
          currentTotal: 25,
          totalIsManual: true,
        })
      ).toBe(25);
    });

    it('falls back to 0 if marked manual with nothing stored', () => {
      expect(
        resolveAttendeeTotal({
          virtual: false,
          hasZoomStats: false,
          eventAttendees: rows('premium'),
          badgedAttendees: 1,
          totalIsManual: true,
        })
      ).toBe(0);
    });

    it('treats undefined eventAttendees as no roster', () => {
      expect(
        resolveAttendeeTotal({
          virtual: false,
          hasZoomStats: false,
          eventAttendees: undefined,
          badgedAttendees: 3,
        })
      ).toBe(3);
    });
  });

  describe('in-person', () => {
    it('counts every row as a verified check-in, whatever the tier', () => {
      expect(
        resolveAttendeeTotal({
          virtual: false,
          hasZoomStats: false,
          eventAttendees: rows('premium', 'meaningful', 'low', undefined),
          badgedAttendees: 1,
        })
      ).toBe(4);
    });

    it('ignores badge count when a roster exists', () => {
      expect(
        resolveAttendeeTotal({
          virtual: false,
          hasZoomStats: false,
          eventAttendees: rows('premium', 'premium'),
          badgedAttendees: 99,
        })
      ).toBe(2);
    });
  });

  describe('virtual with Zoom stats', () => {
    it('counts premium and meaningful, excluding low', () => {
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: true,
          eventAttendees: rows('premium', 'premium', 'meaningful', 'low', 'low'),
          badgedAttendees: 0,
        })
      ).toBe(3);
    });

    it('excludes rows with a missing tier, which are indistinguishable from low', () => {
      // Credicorp shape: 46 premium + 35 untiered rows -> 46.
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: true,
          eventAttendees: rows('premium', undefined, undefined),
          badgedAttendees: 0,
        })
      ).toBe(1);
    });

    it('excludes the registered tier', () => {
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: true,
          eventAttendees: rows('premium', 'registered'),
          badgedAttendees: 0,
        })
      ).toBe(1);
    });

    it('counts a badge earner promoted to premium despite low Zoom overlap', () => {
      // The promotion happens upstream in badgeSync; the tier is what is read here.
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: true,
          eventAttendees: rows('premium', 'low'),
          badgedAttendees: 1,
        })
      ).toBe(1);
    });
  });

  describe('virtual without Zoom stats', () => {
    it('falls back to badged attendees even though rows exist', () => {
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: false,
          eventAttendees: rows('premium', 'premium', 'meaningful'),
          badgedAttendees: 2,
        })
      ).toBe(2);
    });

    it('can legitimately return 0 when nobody earned a badge', () => {
      expect(
        resolveAttendeeTotal({
          virtual: true,
          hasZoomStats: false,
          eventAttendees: rows('meaningful'),
          badgedAttendees: 0,
        })
      ).toBe(0);
    });
  });
});
