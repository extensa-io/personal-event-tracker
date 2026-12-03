// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const { listReviews, rosterSource } = vi.hoisted(() => ({ listReviews: vi.fn(async () => ({ total: 2 })), rosterSource: { value: 'imported' as 'imported' | 'badge-derived' | 'no-roster' | 'unknown' } }));
vi.mock('@/server/repositories/attendeeReviewRepository', () => ({ listAttendeeReviews: listReviews }));

vi.mock('@/auth', () => ({ auth: async () => ({ user: { role: 'viewer' } }) }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/attendees/authority', () => ({ canonicalAuthorityEnabled: () => false }));
vi.mock('@/components/BadgeCard', () => ({ BadgeCard: () => null }));
vi.mock('@/lib/events', () => ({ getEventById: async () => ({
  name: 'Layout fixture', type: 'Workshop', status: 'Completed', language: 'English',
  location: { virtual: true, region: 'EMEA' }, period: { date: '2026-01-01', fiscalYear: 'FY26', quarter: 'Q1' },
  zoomStats: { effectiveWindow: { start: '10:00', end: '11:00' }, totalParticipants: 4 },
  eventAttendees: [{ attendeeId: 'one' }], attendeeListSource: rosterSource.value,
  unlinkedEarners: [{ name: 'One', emails: ['one@example.test'], badges: ['Badge'] }, { name: 'Two', emails: ['two@example.test'], badges: ['Badge'] }],
  possibleMatches: [{ badgedUserEmails: ['ONE@example.test'] }],
  report: { nps: 80, csat: 90, betterEquipped: 95, attendees: { totalBadges: 2, badgedAttendees: 1, badgesByAttendees: 1 } },
}) }));
vi.mock('@/server/repositories/attendeeRepository', () => ({
  getEventAttendees: async () => [{ attendeeId: 'one', name: 'One', email: '', engagement: 'premium', badges: [] }],
  getBadgeDuplicateReviewGroups: async () => [],
}));
import EventDetailPage from '@/app/events/[id]/page';

beforeEach(() => { rosterSource.value = 'imported'; listReviews.mockClear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('event detail layout', () => {
  it.each([['badge-derived', 'Badges only'], ['no-roster', 'No roster'], ['unknown', 'Source unknown']] as const)('shows %s provenance only on detail with an event-scoped review tag', async (source, label) => {
    rosterSource.value = source;
    render(await EventDetailPage({ params: Promise.resolve({ id: 'fixture' }) }));
    expect(screen.getByText(label, { exact: true })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Duplicate review' }).getAttribute('href')).toBe('/attendees/reviews?eventId=fixture');
    expect(listReviews).toHaveBeenCalledExactlyOnceWith(1, 'fixture', 'duplicates');
  });
  it('groups metadata, attendance and reports and replaces inline match panels', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(await EventDetailPage({ params: Promise.resolve({ id: 'fixture' }) }));
    const headings = screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent);
    expect(headings.slice(0, 3)).toEqual(['Event Details', 'Attendees', 'Report']);
    expect(screen.queryByRole('heading', { name: 'Location' })).toBeNull();
    expect(screen.getByText('Virtual')).toBeTruthy();
    const details = screen.getByRole('heading', { name: 'Event Details' }).closest('section')!;
    expect(details.textContent).toContain('10:00 – 11:00');
    const schedule = screen.getByLabelText('Schedule and access');
    const location = screen.getByLabelText('Format and location');
    expect(schedule.children).toHaveLength(3);
    expect(location.children).toHaveLength(3);
    expect(schedule.textContent).toContain('Date:');
    expect(schedule.textContent).toContain('Window:');
    expect(schedule.textContent).toContain('Language:');
    expect(schedule.textContent).toContain('Landing Page:');
    expect(location.textContent).toContain('Format:');
    expect(location.textContent).toContain('Location:');
    expect(location.textContent).toContain('Region:');
    const attendance = screen.getByRole('heading', { name: 'Attendees' }).closest('section')!;
    expect(attendance.querySelector('table')).toBeTruthy();
    const engaged = screen.getByText('Engaged attendees', { selector: 'span' }).parentElement!;
    expect(engaged.querySelector('svg')).toBeTruthy();
    expect(engaged.parentElement!.className).toContain('bg-mongodb-green/20');
    expect(engaged.parentElement!.className).toContain('order-1');
    expect(screen.getByText('Zoom attendees', { selector: 'span' }).parentElement!.parentElement!.className).toContain('order-2');
    expect(screen.getByText('Premium', { exact: true, selector: 'span.uppercase' }).parentElement!.parentElement!.className).toContain('bg-mongodb-green/20');
    const npsGrid = screen.getByText('NPS', { exact: true, selector: 'span' }).parentElement!.parentElement!.parentElement!;
    expect(npsGrid.textContent).toContain('CSAT');
    expect(npsGrid.textContent).toContain('Better Equipped');
    expect(npsGrid.textContent).not.toContain('Total Badges');
    const badgeGrid = screen.getByText('Total Badges', { exact: true, selector: 'span' }).parentElement!.parentElement!.parentElement!;
    expect(badgeGrid.textContent).toContain('Badged Attendees');
    expect(badgeGrid.textContent).toContain('Badges by Attendees');
    expect(screen.getByText('Possible duplicates to review: 2')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review' }).getAttribute('href')).toBe('/attendees/reviews?eventId=fixture');
    expect(screen.queryByText(/badge-earner groups? need review/)).toBeNull();
    for (const label of ['Attendee metric explanations', 'Report metric explanations', 'Duplicate review explanation']) {
      expect(screen.getByLabelText(label).tagName).toBe('SUMMARY');
    }
    expect(errors.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false);
    expect(listReviews).toHaveBeenCalledWith(1, 'fixture', 'duplicates');
  });
  it('hides the review notice when the pending duplicate queue is empty despite retained badge observations', async () => {
    listReviews.mockResolvedValueOnce({ total: 0 });
    render(await EventDetailPage({ params: Promise.resolve({ id: 'fixture' }) }));
    expect(screen.queryByRole('link', { name: 'Review' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Duplicate review' })).toBeNull();
    expect(screen.queryByText(/duplicates to review/)).toBeNull();
  });
});
