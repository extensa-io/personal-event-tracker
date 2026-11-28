// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AttendeeJobs } from '@/components/AttendeeJobs';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('Attendee Jobs UI', () => {
  it('requires confirmation, polls durable status and preserves ambiguous request key on retry', async () => {
    const keys: string[] = [];
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === 'POST') {
        keys.push(JSON.parse(options.body as string).requestKey);
        return new Response(JSON.stringify(keys.length === 1 ? { error: 'Acceptance unconfirmed' } : { id: 'fixture' }), { status: keys.length === 1 ? 503 : 202 });
      }
      return new Response(JSON.stringify({ enabled: true, jobs: [] }));
    });
    vi.stubGlobal('fetch', fetcher);
    render(<AttendeeJobs canEdit />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh All Badges' }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh All Badges' }));
    expect(keys).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refresh' }));
    await screen.findByRole('alert');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm refresh' }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refresh' }));
    await waitFor(() => expect(keys).toHaveLength(2)); expect(keys[0]).toBe(keys[1]);
  });
  it('shows disabled environment and viewer cannot enqueue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ enabled: false, jobs: [] }))));
    render(<AttendeeJobs canEdit={false} />);
    await screen.findByText('Background refresh is not enabled in this environment.');
    expect(screen.queryByRole('button', { name: 'Refresh All Badges' })).toBeNull();
  });
  it('renders truthful failures, outcomes, change summary and retry/cancel controls', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ enabled: true, jobs: [{ _id: 'a'.repeat(24), kind: 'badge-refresh', state: 'failed', createdAt: '2026-11-27', updatedAt: '2026-11-27', cancelRequested: false,
      items: [{ eventId: 'b'.repeat(24), state: 'complete', attempts: 1, beforeBadges: 2, result: { totalBadges: 4 } }, { eventId: 'c'.repeat(24), state: 'failed', attempts: 3, error: 'Provider failed' }] }] }))));
    render(<AttendeeJobs canEdit />);
    await screen.findByText('Badge refresh · failed');
    expect(screen.getByText('Completed-event badge change: 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry failures / resume dispatch' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel remaining work' })).toBeNull();
    expect(screen.getByText('Provider failed')).toBeTruthy();
  });
});
