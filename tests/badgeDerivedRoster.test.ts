import { describe, it, expect } from 'vitest';
import { ObjectId } from 'mongodb';
import { rebuildBadgeDerivedRoster } from '@/lib/badgeDerivedRoster';
import { upsertAttendee } from '@/server/repositories/attendeeRepository';

describe('badge-derived roster refresh', () => {
  it('includes new earners on later refreshes and removes disappeared earners', async () => {
    const first = { name: 'First', emails: ['first@example.com'], badges: ['Indexing'] };
    const later = { name: 'Later', emails: ['later@example.com'], badges: ['Indexing'] };
    expect(await rebuildBadgeDerivedRoster([first])).toHaveLength(1);
    expect(await rebuildBadgeDerivedRoster([first, later])).toHaveLength(2);
    expect(await rebuildBadgeDerivedRoster([later])).toHaveLength(1);
  });

  it('preserves human identity and off-roster decisions', async () => {
    const attendeeId = await upsertAttendee({ name: 'Reviewed person', email: 'reviewed@example.com', company: '', jobTitle: '' });
    const rows = await rebuildBadgeDerivedRoster([
      { name: 'Alias one', emails: ['one@example.com'], badges: ['Indexing'] },
      { name: 'Alias two', emails: ['two@example.com'], badges: ['Indexing'] },
      { name: 'Outside', emails: ['outside@example.com'], badges: ['Indexing'] },
    ], [
      { emails: ['one@example.com'], attendeeId: attendeeId.toString() },
      { emails: ['two@example.com'], attendeeId: attendeeId.toString() },
      { emails: ['outside@example.com'], attendeeId: null },
    ]);
    expect(rows).toEqual([{ attendeeId: new ObjectId(attendeeId), engagement: 'premium' }]);
  });
});
