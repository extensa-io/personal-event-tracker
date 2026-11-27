import { describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
import { renderToStaticMarkup } from 'react-dom/server';
import { attendeeReturnHref } from '@/lib/attendeeNavigation';
import { AttendeeDirectory } from '@/components/AttendeeDirectory';
import { AttendeeProfile } from '@/components/AttendeeProfile';
import { emptyAttendeeSearch } from '@/lib/attendeeSearch';

describe('attendee search return navigation', () => {
  it('carries applied query/spec/mode/page through the profile and back', () => {
    const spec = JSON.stringify({ profileGroups: [], city: 'Montreal' });
    const html = renderToStaticMarkup(<AttendeeDirectory rawQuery="People from Montreal" specification={spec} mode="intent" parsed={emptyAttendeeSearch()} result={{
      total: 60, page: 2, pageSize: 25, rows: [{ id: 'person', name: 'Example', emails: [], company: '', jobTitle: '', badgeCount: 0, participationCount: 1 }],
    }} />);
    const href = html.match(/href="([^\"]*\/attendees\/person[^\"]*)"/)![1].replaceAll('&amp;', '&');
    const returnTo = new URL(href, 'https://directory.invalid').searchParams.get('returnTo')!;
    const back = attendeeReturnHref(returnTo);
    const params = new URL(back, 'https://directory.invalid').searchParams;
    expect(params.get('q')).toBe('People from Montreal');
    expect(params.get('spec')).toBe(spec);
    expect(params.get('page')).toBe('2');
    expect(params.get('mode')).toBe('intent');
    const profile = renderToStaticMarkup(<AttendeeProfile attendee={{ name: 'Example', emails: [], company: '', jobTitle: '' }} history={[]} backHref={back} />);
    expect(profile).toContain(back.replaceAll('&', '&amp;'));
  });
  it('refuses external or non-directory return paths', () => {
    for (const path of ['https://evil.example', '//evil.example/attendees', '/attendees/jobs', '/attendees/../api/events', '/attendees\\evil']) {
      expect(attendeeReturnHref(path)).toBe('/attendees');
    }
    expect(attendeeReturnHref()).toBe('/attendees');
    expect(attendeeReturnHref('/attendees?q=Acme&unexpected=value')).toBe('/attendees?q=Acme');
  });
});
