// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EventAttendeeTable, type EventAttendeeRow } from '@/components/EventAttendeeTable';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('event attendee row identity', () => {
  it('renders missing/null names and shared emails without duplicate keys', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const attendees = [
      { attendeeId: 'one', name: null, email: null, badges: ['One'] },
      { attendeeId: 'two', name: null, email: null, badges: ['Two'] },
      { attendeeId: 'three', name: 'Same Name', email: 'shared@example.com', badges: ['Three'] },
      { attendeeId: 'four', name: 'Same Name', email: 'shared@example.com', badges: ['Four'] },
    ].map(a => ({ ...a, engagement: 'premium' })) as unknown as EventAttendeeRow[];
    render(<EventAttendeeTable attendees={attendees} />);
    expect(screen.getAllByRole('row', { hidden: true })).toHaveLength(5);
    fireEvent.click(screen.getByText('Email', { exact: true }));
    expect(errors.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false);
  });

  it('keeps expansion on the correct same-name person after sorting', () => {
    render(<EventAttendeeTable attendees={[
      { attendeeId: 'one', name: 'Same Name', email: '', engagement: 'premium', badges: ['First badge'] },
      { attendeeId: 'two', name: 'Same Name', email: '', engagement: 'premium', badges: ['Second badge', 'Another badge'] },
    ]} />);
    const names = screen.getAllByText('Same Name');
    fireEvent.click(names[1]);
    expect(screen.getByText('First badge')).toBeTruthy();
    expect(screen.queryByText('Second badge')).toBeNull();
    fireEvent.click(screen.getByText('Badges', { exact: true }));
    expect(screen.getByText('First badge')).toBeTruthy();
    expect(screen.queryByText('Second badge')).toBeNull();
  });

  it('supports legacy callers without IDs and duplicate input IDs without key collisions', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const row: EventAttendeeRow = { name: '', email: '', engagement: 'low', badges: [] };
    render(<EventAttendeeTable attendees={[row, row, { ...row, attendeeId: 'duplicate' }, { ...row, attendeeId: 'duplicate' }]} />);
    expect(errors.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false);
  });
});
