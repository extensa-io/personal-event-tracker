// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AttendeeSearchForm } from '@/components/AttendeeSearchForm';
const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); push.mockReset(); });

describe('intent search interaction', () => {
  it('interprets only on explicit submission without provider explanatory copy', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'ready', specification: { profileGroups: [] } }) });
    vi.stubGlobal('fetch', fetch);
    render(<AttendeeSearchForm query="Manulife junior employees" />);
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByText(/AI intent search sends/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(fetch.mock.calls[0][1].body).toBe(JSON.stringify({ q: 'Manulife junior employees' }));
    expect(push.mock.calls[0][0]).toContain('spec=');
  });
  it('shows clarification without navigating or claiming zero matches', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ status: 'clarify', question: 'Do you mean event participation?' }) }));
    render(<AttendeeSearchForm query="People living in Montreal" />);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Do you mean event participation?'));
    expect(push).not.toHaveBeenCalled();
  });
  it('offers explicit literal search without calling AI', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    render(<AttendeeSearchForm query="Sr Engineer" />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'literal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(fetch).not.toHaveBeenCalled();
    expect(push.mock.calls[0][0]).toContain('mode=literal');
  });
  it('keeps the mode dropdown directly after the text box and clears only applied searches', () => {
    const { rerender } = render(<AttendeeSearchForm query="" />);
    const input = screen.getByRole('textbox', { name: 'Search attendees' });
    expect(input.getAttribute('type')).toBe('text');
    expect(input.nextElementSibling).toBe(screen.getByRole('combobox', { name: 'Search mode' }));
    expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(input, { target: { value: 'Unsubmitted query' } });
    expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true);
    rerender(<AttendeeSearchForm query="applied" searchApplied />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(push).toHaveBeenCalledWith('/attendees');
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
  });

  it('shows unavailable errors without silently switching semantics', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
    render(<AttendeeSearchForm query="engineers at Acme" />);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('unavailable'));
    expect(push).not.toHaveBeenCalled();
  });
});
