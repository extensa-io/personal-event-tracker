// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FiltersDropdown } from '@/components/FiltersDropdown';
const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation, usePathname: () => '/', useSearchParams: () => new URLSearchParams('fy=FY27&q=Q1') }));
afterEach(() => { cleanup(); navigation.push.mockClear(); });
describe('responsive event filters', () => {
  it('wraps narrow controls without changing labels or desktop widths', () => {
    const { container } = render(<FiltersDropdown fiscalYears={['FY27']} selectedFY="FY27" selectedQuarter="Q1" />);
    expect(container.firstElementChild?.classList.contains('flex-wrap')).toBe(true);
    for (const name of ['Fiscal Year', 'Quarter']) {
      const select = screen.getByRole('combobox', { name });
      expect(select.classList.contains('w-32')).toBe(true);
      expect(select.classList.contains('sm:w-36')).toBe(true);
    }
  });
  it('stores event type and fiscal filters for return navigation', () => {
    render(<FiltersDropdown fiscalYears={['FY27']} selectedFY="FY27" selectedQuarter="Q1" selectedType="All" />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Event type' }), { target: { value: 'Bootcamp' } });
    expect(navigation.push).toHaveBeenCalledWith('/?fy=FY27&q=Q1&type=Bootcamp');
    expect(decodeURIComponent(document.cookie)).toContain('"type":"Bootcamp"');
  });
  it('preserves fiscal scope and removes the all-quarter filter', () => {
    render(<FiltersDropdown fiscalYears={['FY27']} selectedFY="FY27" selectedQuarter="Q1" />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Quarter' }), { target: { value: 'All' } });
    expect(navigation.push).toHaveBeenCalledWith('/?fy=FY27');
  });
});
