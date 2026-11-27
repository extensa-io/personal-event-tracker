import { describe, it, expect, vi } from 'vitest';
import { stripPerEventData } from '@/lib/duplicate-event';

const SOURCE = {
  _id: 'abc123',
  name: 'Developer Day Montreal',
  type: 'Developer Day',
  status: 'Completed',
  startTime: '09:00',
  duration: { hours: 6, minutes: 30 },
  location: { virtual: false, city: 'Montreal', country: 'Canada', region: 'AMER' },
  language: 'English',
  period: { date: '2026-05-12', fiscalYear: 'FY27', quarter: 'Q2' },
  landingPage: 'https://example.com/devday',
  report: {
    nps: 72,
    csat: 4.6,
    betterEquipped: 91,
    attendees: { total: 140, badgedAttendees: 98, totalBadges: 155, badgesByAttendees: 120 },
    reviews: [{ attendee: { name: 'Ana', email: 'ana@example.com', company: 'Acme' }, text: 'Great' }],
    insights: [{ name: 'Ana', email: 'ana@example.com', text: 'Wants Atlas Search depth' }],
  },
  files: [{ name: 'Slides', link: 'https://example.com/slides' }],
  sessions: [
    {
      presentation: { _id: 'p1', name: 'MongoDB Overview' },
      presenter: { _id: 'r1', name: 'Néstor Daza', role: 'Developer Advocate' },
      link: 'https://example.com/session-recording',
      badges: [{ name: 'Data Modeling', link: 'https://skills/deliveries/1', totalEarned: 98 }],
    },
  ],
  eventAttendees: [{ attendeeId: 'a1', engagement: 'premium' }],
  attendeeListImported: true,
  badgedUsers: [{ name: 'Ana', emails: ['ana@example.com'], badges: ['Data Modeling'] }],
  zoomStats: { totalParticipants: 140 },
  possibleMatches: [{ attendeeName: 'Ana', confidence: 72 }],
  unlinkedEarners: [{ name: 'Bob', emails: ['bob@example.com'], badges: ['Data Modeling'] }],
  rejectedMatches: [{ attendeeId: 'a1', earnerEmail: 'bob@example.com' }],
};

describe('stripPerEventData', () => {
  it('zeroes every score and attendee count', () => {
    const copy = stripPerEventData(SOURCE);

    expect(copy.report).toEqual({
      nps: 0,
      csat: 0,
      betterEquipped: 0,
      attendees: { total: 0, badgedAttendees: 0, totalBadges: 0, badgesByAttendees: 0 },
      reviews: [],
      insights: [],
    });
  });

  it('drops imported attendee and badge-matching state', () => {
    const copy = stripPerEventData(SOURCE);

    expect(copy).not.toHaveProperty('eventAttendees');
    expect(copy).not.toHaveProperty('attendeeListImported');
    expect(copy).not.toHaveProperty('badgedUsers');
    expect(copy).not.toHaveProperty('zoomStats');
    expect(copy).not.toHaveProperty('possibleMatches');
    expect(copy).not.toHaveProperty('badgeEmailConflicts');
    expect(copy).not.toHaveProperty('badgeDuplicateReviewGroups');
    expect(copy).not.toHaveProperty('attendeeIdentityRevision');
    expect(copy).not.toHaveProperty('unlinkedEarners');
    expect(copy).not.toHaveProperty('rejectedMatches');
  });

  it('keeps sessions but clears their delivery-specific links', () => {
    const copy = stripPerEventData(SOURCE);

    expect(copy.sessions).toHaveLength(1);
    expect(copy.sessions![0].presentation).toEqual({ _id: 'p1', name: 'MongoDB Overview' });
    expect(copy.sessions![0].presenter).toEqual({
      _id: 'r1',
      name: 'Néstor Daza',
      role: 'Developer Advocate',
    });
    expect(copy.sessions![0].link).toBe('');
    expect(copy.sessions![0].badges).toEqual([]);
  });

  it('clears the date and resets the fiscal period to the current one', () => {
    vi.setSystemTime(new Date('2026-08-17T12:00:00Z'));
    const copy = stripPerEventData(SOURCE);

    // Source ran in FY27 Q2; the copy is a new run happening in FY27 Q3.
    expect(copy.period).toEqual({ date: '', fiscalYear: 'FY27', quarter: 'Q3' });
    vi.useRealTimers();
  });

  it('keeps the landing page', () => {
    const copy = stripPerEventData(SOURCE);
    expect(copy.landingPage).toBe('https://example.com/devday');
  });

  it('keeps the reusable shape of the event, including files', () => {
    const copy = stripPerEventData(SOURCE);

    expect(copy.name).toBe('Developer Day Montreal');
    expect(copy.type).toBe('Developer Day');
    expect(copy.location).toEqual(SOURCE.location);
    expect(copy.language).toBe('English');
    expect(copy.startTime).toBe('09:00');
    expect(copy.duration).toEqual({ hours: 6, minutes: 30 });
    expect(copy.files).toEqual([{ name: 'Slides', link: 'https://example.com/slides' }]);
  });

  it('does not mutate the source event', () => {
    stripPerEventData(SOURCE);

    expect(SOURCE.report.nps).toBe(72);
    expect(SOURCE.sessions[0].badges).toHaveLength(1);
    expect(SOURCE.period.date).toBe('2026-05-12');
  });

  it('tolerates an event with no sessions', () => {
    const copy = stripPerEventData({
      period: { date: '2026-05-12', fiscalYear: 'FY27', quarter: 'Q2' },
      sessions: undefined,
    });
    expect(copy.sessions).toEqual([]);
  });
});
