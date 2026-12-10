import { describe, expect, it } from 'vitest';
import { analyzeZoomDurationCsv, isZoomDurationCsv } from '@/lib/zoom-duration';
const csv = (rows: string) => '\uFEFFTopic,ID,Host,Duration (minutes),Start time,End time,Participants\nSynthetic,123,Host,100,,,9\n\nName (original name),Email,Total duration (minutes),Guest\n' + rows;
describe('Zoom duration-only export', () => {
  it('detects the summary-prefixed format and scores without fictional clock times', () => {
    const input = csv('Person A,a@example.test,66,Yes\nPerson B,b@example.test,50,Yes\nPerson C,c@example.test,49,Yes');
    expect(isZoomDurationCsv(input)).toBe(true);
    const result = analyzeZoomDurationCsv(input);
    expect(result.effectiveWindow).toBeNull();
    expect(result.attendees.map(p => p.tier)).toEqual(['premium', 'meaningful', 'low']);
    expect(result.warnings.some(w => w.includes('9 participants'))).toBe(true);
  });
  it('uses longest duration per email, caps excess, skips staff and missing emails', () => {
    const result = analyzeZoomDurationCsv(csv('Person A,a@example.test,30,Yes\nPerson A,A@example.test,40,Yes\nPerson B,b@example.test,241,Yes\nStaff,host@mongodb.com,100,No\nUnknown,,80,Yes'));
    expect(result.totalParticipants).toBe(5);
    expect(result.analyzedParticipants).toBe(2);
    expect(result.attendees.map(p => [p.engagementPct, p.tier])).toEqual([[40, 'low'], [100, 'premium']]);
    expect(result.warnings.some(w => w.includes('not summed'))).toBe(true);
  });
  it('rejects malformed durations instead of falling into guest-list import', () => {
    expect(() => analyzeZoomDurationCsv(csv('Person,a@example.test,bad,Yes'))).toThrow('invalid participant duration');
    expect(() => analyzeZoomDurationCsv(csv('Person,a@example.test,-1,Yes'))).toThrow('invalid participant duration');
    expect(isZoomDurationCsv('Name,Email\nPerson,a@example.test')).toBe(false);
  });
});
