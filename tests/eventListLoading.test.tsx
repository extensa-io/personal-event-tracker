// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ObjectId } from 'mongodb';
import type { WithId } from 'mongodb';
import type { IEvent } from '@/server/models/event';
import { UserRole } from '@/server/models/user';
import { Suspense, isValidElement } from 'react';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({ events: vi.fn(), reviews: vi.fn(() => { throw new Error('List must not discover reviews'); }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/auth', () => ({ auth: async () => ({ user: { role: 'viewer' } }) }));
vi.mock('@/lib/events', () => ({ getEventsByFiscalYear: mocks.events }));
vi.mock('@/server/repositories/attendeeReviewRepository', () => ({ findEventsWithPendingDuplicateReviews: mocks.reviews, listAttendeeReviews: mocks.reviews }));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>Events</header> }));
vi.mock('@/components/FiltersDropdown', () => ({ FiltersDropdown: () => null }));
vi.mock('@/components/DeleteEventModal', () => ({ DeleteEventModal: () => null }));
vi.mock('next/link', () => ({ default: ({ children, prefetch, ...props }: { children: ReactNode; prefetch?: boolean }) => <a {...props} data-prefetch={String(prefetch)}>{children}</a> }));
import HomePage from '@/app/page';
import { EventsList } from '@/components/EventsList';

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const fixture = () => ({ _id: new ObjectId(), name: 'Fast event', type: 'Workshop', location: { city: 'Test', country: 'Test', region: 'Americas' }, period: { date: '2026-01-01', fiscalYear: 'FY27', quarter: 'Q1' }, sessions: [], report: { attendees: { total: 12 } } }) as unknown as WithId<IEvent>;
function childrenOf(node: ReactNode): ReactNode[] {
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const children = node.props.children;
  return Array.isArray(children) ? children : [children];
}
function findEventContent(node: ReactNode): (() => Promise<ReactNode>) | undefined {
  if (isValidElement<{ children?: ReactNode }>(node) && node.type === Suspense && isValidElement(node.props.children) && typeof node.props.children.type === 'function') {
    const child = node.props.children;
    if (typeof child.type === 'function' && child.type.name === 'EventsContent') return () => (child.type as (props: unknown) => Promise<ReactNode>)(child.props);
  }
  for (const child of childrenOf(node)) { const found = findEventContent(child); if (found) return found; }
}
describe('event list stays independent of identity review', () => {
  it('loads only fiscal-scope events without invoking review discovery', async () => {
    mocks.events.mockResolvedValue([fixture()]);
    const page = await HomePage({ searchParams: Promise.resolve({ fy: 'FY27', q: 'Q1' }) });
    const content = findEventContent(page)!;
    render(await content());
    expect(screen.getByRole('heading', { name: 'Fast event' })).toBeTruthy();
    expect(mocks.events).toHaveBeenCalledWith('FY27', 'Q1', 'All');
    expect(mocks.reviews).not.toHaveBeenCalled();
  });
  it('never reads roster provenance or review evidence to render cards', () => {
    const event = fixture();
    for (const key of ['attendeeListSource', 'attendeeListImported', 'possibleMatches', 'unlinkedEarners', 'badgeEmailConflicts', 'badgeDuplicateReviewGroups']) Object.defineProperty(event, key, { get() { throw new Error(`Unexpected tag calculation: ${key}`); } });
    render(<EventsList events={[event]} userRole={UserRole.Admin} />);
    for (const tag of ['No roster', 'Badges only', 'Source unknown', 'Match review', 'Duplicate review']) expect(screen.queryByText(tag, { exact: true })).toBeNull();
    for (const link of screen.getAllByRole('link')) expect(link.getAttribute('data-prefetch')).toBe('false');
  });
});
