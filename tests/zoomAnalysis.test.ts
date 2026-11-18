import { describe, expect, it } from 'vitest';
import { computeZoomAnalysis, type ZoomParticipant } from '@/lib/zoom-analysis';

const person = (email: string, joinTime: string, leaveTime: string): ZoomParticipant => ({ name: email, email, joinTime, leaveTime });

describe('Zoom arrival-wave analysis', () => {
  it('ignores early staff, deduplicates first joins and uses the arrival-wave median', () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, i) => person(`host${i}@mongodb.com`, '5:00 AM', '8:00 AM')),
      ...Array.from({ length: 5 }, (_, i) => person(`a${i}@test.com`, '5:30 AM', '7:30 AM')),
      ...Array.from({ length: 8 }, (_, i) => person(`b${i}@test.com`, '5:31 AM', '7:30 AM')),
      ...Array.from({ length: 5 }, (_, i) => person(`c${i}@test.com`, '5:32 AM', '7:30 AM')),
      ...Array.from({ length: 40 }, () => person('a0@test.com', '6:00 AM', '7:30 AM')),
    ];
    const result = computeZoomAnalysis(rows, 120);
    expect(result.effectiveWindow).toEqual({ start: '5:31 AM', end: '7:31 AM' });
    expect(result.analyzedParticipants).toBe(18);
    expect(result.attendanceRate).toBe(100);
    expect(result.warnings).toEqual([]);
  });

  it('unions reconnects without double-counting overlapping connections', () => {
    const result = computeZoomAnalysis([
      person('alice@test.com', '10:00 AM', '10:20 AM'),
      person('ALICE@test.com', '10:30 AM', '10:50 AM'),
      person('alice@test.com', '10:35 AM', '10:45 AM'),
      person('bob@test.com', '10:00 AM', '10:30 AM'),
      person('carol@test.com', '10:00 AM', '10:29 AM'),
    ], 60);
    expect(result.attendees.map(p => [p.email, p.engagementPct, p.tier])).toEqual([
      ['alice@test.com', 66.7, 'premium'],
      ['bob@test.com', 50, 'meaningful'],
      ['carol@test.com', 48.3, 'low'],
    ]);
    expect(result.attendanceRate).toBe(33.3);
    expect(result.meaningfulEngagement).toBe(2);
  });

  it('handles midnight in export time', () => {
    const result = computeZoomAnalysis([
      person('alice@test.com', '11:30 PM', '12:30 AM'),
      person('bob@test.com', '11:30 PM', '12:15 AM'),
    ], 60);
    expect(result.effectiveWindow).toEqual({ start: '11:30 PM', end: '12:30 AM' });
    expect(result.premiumEngagement).toBe(2);
  });

  it('warns rather than silently shortening an excessive duration', () => {
    const result = computeZoomAnalysis([
      person('alice@test.com', '10:00 AM', '11:00 AM'),
      person('bob@test.com', '10:00 AM', '11:00 AM'),
    ], 120);
    expect(result.effectiveWindow.end).toBe('12:00 PM');
    expect(result.warnings[0]).toContain('duration');
  });

  it('rejects invalid times, empty exports and invalid durations', () => {
    expect(() => computeZoomAnalysis([], 60)).toThrow('No Zoom participants');
    expect(() => computeZoomAnalysis([person('a@test.com', 'bad', '11:00 AM')], 60)).toThrow('Invalid Zoom time');
    expect(() => computeZoomAnalysis([person('a@test.com', '10:00 AM', '11:00 AM')], 0)).toThrow('positive duration');
  });
});
