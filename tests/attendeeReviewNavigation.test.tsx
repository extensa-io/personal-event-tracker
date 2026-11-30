import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@/server/models/user';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), list: vi.fn(), redirect: vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }) }));
vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/server/repositories/attendeeReviewRepository', () => ({ listAttendeeReviews: mocks.list }));
vi.mock('@/components/AttendeeReviews', () => ({ AttendeeReviews: () => null }));
import Page from '@/app/attendees/reviews/page';

const eventId = '6afca7778194d1bf0592b0ab';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { role: UserRole.Admin } });
});
describe('review queue navigation', () => {
  it('returns to the event after a refresh finds no remaining duplicates', async () => {
    mocks.list.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 25 });
    await expect(Page({ searchParams: Promise.resolve({ eventId }) })).rejects.toThrow(`REDIRECT:/events/${eventId}`);
    expect(mocks.list).toHaveBeenCalledWith(1, eventId, 'duplicates');
  });
  it('returns to the first review page rather than skipping remaining matches', async () => {
    mocks.list.mockResolvedValue({ rows: [], total: 3, page: 2, pageSize: 25 });
    await expect(Page({ searchParams: Promise.resolve({ eventId, page: '2' }) })).rejects.toThrow(`REDIRECT:/attendees/reviews?eventId=${eventId}`);
  });
  it('keeps the global empty queue on the review page', async () => {
    mocks.list.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 25 });
    await Page({ searchParams: Promise.resolve({}) });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
