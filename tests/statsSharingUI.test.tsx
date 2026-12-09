// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StatsSharing } from '@/components/StatsSharing';
import { authConfig } from '@/auth.config';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
describe('Stats share controls', () => {
  it('creates a public link with exactly the selected filters and offers downloads', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('[]'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ path: '/shared/stats/synthetic-token' })))
      .mockResolvedValueOnce(new Response('[]'));
    render(<StatsSharing fy="FY27" quarter="Q4" presenter="Nestor Daza" heading={<h1>Event Statistics</h1>} />);
    const exportButton = screen.getByRole('button', { name: 'Export (public)' });
    const titleRow = screen.getByRole('heading', { name: 'Event Statistics' }).parentElement!.parentElement!;
    expect(titleRow.contains(exportButton)).toBe(true);
    expect(titleRow.className).toContain('justify-between');
    expect(exportButton.className).toContain('shrink-0');
    fireEvent.click(exportButton);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Create / retrieve public report' }));
    expect((await screen.findByRole('link', { name: 'Open public report' })).getAttribute('href')).toBe('/shared/stats/synthetic-token');
    expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({ fy: 'FY27', quarter: 'Q4', presenter: 'Nestor Daza' });
    expect(screen.getByRole('link', { name: 'Download CSV' }).getAttribute('href')).toContain('quarter=Q4');
    expect(screen.getByRole('button', { name: 'Print / Save as PDF' })).toBeTruthy();
  });
  it('keeps one title/action row and clears export state when presenter filters change', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]'));
    const view = render(<StatsSharing fy="FY27" quarter="Q4" presenter="All" heading={<h1>Event Statistics</h1>} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export (public)' }));
    expect(screen.getByRole('region', { name: 'Share statistics' })).toBeTruthy();
    view.rerender(<StatsSharing fy="FY27" quarter="Q4" presenter="Nestor Daza" heading={<h1>Event Statistics</h1>} />);
    expect(screen.getAllByRole('heading', { name: 'Event Statistics' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Export (public)' })).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Share statistics' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Export (public)' }));
    expect(screen.getByRole('region', { name: 'Share statistics' }).textContent).toContain('Nestor Daza');
  });
  it('allows only token-shaped public stats pages through page authorization', () => {
    const authorized = authConfig.callbacks!.authorized!;
    const invoke = (pathname: string) => authorized({ auth: null, request: { nextUrl: new URL(`http://localhost${pathname}`) } } as never);
    expect(invoke(`/shared/stats/${'a'.repeat(64)}`)).toBe(true);
    expect(invoke('/stats')).toBe(false);
    expect(invoke('/shared/stats')).toBe(false);
    expect(invoke(`/shared/stats/${'a'.repeat(64)}/edit`)).toBe(false);
  });
});
