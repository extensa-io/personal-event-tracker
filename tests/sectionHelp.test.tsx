// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SectionHelp } from '@/components/SectionHelp';

afterEach(cleanup);
describe('section help dismissal', () => {
  it('closes on page clicks, including inside the help text', () => {
    render(<><SectionHelp label="Help"><p>Explanation</p></SectionHelp><button>Elsewhere</button></>);
    const details = screen.getByLabelText('Help').closest('details')!;
    details.open = true;
    fireEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(details.open).toBe(false);
    details.open = true;
    fireEvent.click(screen.getByText('Explanation'));
    expect(details.open).toBe(false);
  });
  it('leaves the trigger native toggle alone and closes on Escape with focus restored', () => {
    render(<SectionHelp label="Help">Explanation</SectionHelp>);
    const trigger = screen.getByLabelText('Help');
    const details = trigger.closest('details')!;
    details.open = false;
    fireEvent.click(trigger);
    expect(details.open).toBe(true);
    fireEvent.click(trigger);
    expect(details.open).toBe(false);
    details.open = true;
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
  it('dismisses previously opened help when another trigger is clicked', () => {
    render(<><SectionHelp label="First">One</SectionHelp><SectionHelp label="Second">Two</SectionHelp></>);
    const first = screen.getByLabelText('First').closest('details')!;
    first.open = true;
    fireEvent.click(screen.getByLabelText('Second'));
    expect(first.open).toBe(false);
    expect(screen.getByLabelText('Second').closest('details')!.open).toBe(true);
  });
});
