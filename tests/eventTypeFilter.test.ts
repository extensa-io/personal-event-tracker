import { describe, expect, it } from 'vitest';
import { getDb } from '@/lib/db';
import { getEventsByFiscalYear } from '@/lib/events';
import { parseEventListFilters } from '@/lib/eventListFilters';
describe('event type filters', () => {
  it('combines type with fiscal year and quarter', async () => {
    await (await getDb()).collection('events').insertMany([
      { name: 'Match', type: 'Bootcamp', period: { fiscalYear: 'FY27', quarter: 'Q4' } },
      { name: 'Other type', type: 'Webinar', period: { fiscalYear: 'FY27', quarter: 'Q4' } },
      { name: 'Other quarter', type: 'Bootcamp', period: { fiscalYear: 'FY27', quarter: 'Q1' } },
    ]);
    expect((await getEventsByFiscalYear('FY27', 'Q4', 'Bootcamp')).map(e => e.name)).toEqual(['Match']);
    expect(await getEventsByFiscalYear('FY27', 'Q4', 'All')).toHaveLength(2);
  });
  it('validates persistent preferences and rejects malformed input', () => {
    expect(parseEventListFilters(encodeURIComponent(JSON.stringify({ fy: 'FY27', q: 'Q4', type: 'Bootcamp' })))).toEqual({ fy: 'FY27', q: 'Q4', type: 'Bootcamp' });
    expect(parseEventListFilters('broken')).toEqual({});
    expect(parseEventListFilters(encodeURIComponent(JSON.stringify({ fy: 'bad', q: 'Q5', type: 'invalid' })))).toEqual({});
  });
});
