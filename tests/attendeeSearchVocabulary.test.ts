import { describe, expect, it, vi } from 'vitest';
import { db } from './setup';
import { lookupAttendeeSearchVocabulary, validateVocabularyRequest } from '@/server/repositories/attendeeSearchVocabularyRepository';
import { interpretAttendeeSearch } from '@/lib/attendeeSearchInterpreter';
import { emptyAttendeeSearch, searchSpecification } from '@/lib/attendeeSearch';
const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create }; } }));

describe('bounded database grounding', () => {
  it('returns observed affiliations/titles/locations, excluding lone domains and private profile fields', async () => {
    await db.collection('attendees').insertMany([
      ...[1, 2, 3].map(i => ({ name: `Private ${i}`, emails: [`private${i}@acme.com.br`], company: 'Acme Corporation', jobTitle: 'Sr Software Engineer' })),
      { name: 'Private single', emails: ['private@acme-personal.net'], company: '', jobTitle: 'Jr Developer' },
      { name: 'Merged', emails: ['private@acme.com.br'], company: 'Acme Obsolete', status: 'merged' },
    ]);
    await db.collection('events').insertOne({ location: { country: 'Brazil', city: 'São Paulo', region: 'LATAM' } });
    const vocabulary = await lookupAttendeeSearchVocabulary({ affiliations: ['acme'], titles: ['sr', 'jr'], locations: ['Brazil'] });
    expect(vocabulary.affiliations).toEqual({ companies: ['Acme Corporation'], domains: ['acme.com.br'] });
    expect(vocabulary.titles).toContain('Jr Developer');
    expect(vocabulary.locations).toEqual([{ city: 'São Paulo', country: 'Brazil', region: 'LATAM' }]);
    expect(JSON.stringify(vocabulary)).not.toContain('private');
    expect(JSON.stringify(vocabulary)).not.toContain('Private');
    expect(() => validateVocabularyRequest({ affiliations: [{ $where: 'evil' }], titles: [], locations: [] })).toThrow();
    expect(() => validateVocabularyRequest({ affiliations: ['private@example.com'], titles: [], locations: [] })).toThrow();
  });

  it('feeds observed vocabulary to the second call and rejects invented domain expansions', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-only');
    const lookup = vi.fn().mockResolvedValue({ affiliations: { companies: [], domains: ['acme.com.br'] }, titles: [], locations: [], limits: { domainMinimumProfiles: 3, truncated: false } });
    const first = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'lookup', name: 'lookup_vocabulary', input: { affiliations: ['acme'], titles: [], locations: [] } }] };
    const final = (domain: string) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'submit', name: 'submit_search', input: { status: 'ready', question: null,
      specification: { ...searchSpecification(emptyAttendeeSearch()), profileGroups: [[{ field: 'emails', match: 'domain', terms: [domain] }]] } } }] });
    create.mockReset(); create.mockResolvedValueOnce(first).mockResolvedValueOnce(final('acme.com.br'));
    expect((await interpretAttendeeSearch('Acme employees', lookup)).status).toBe('ready');
    expect(lookup).toHaveBeenCalledWith({ affiliations: ['acme'], titles: [], locations: [] });
    expect(create.mock.calls[1][0].messages[2].content[0].content).toContain('acme.com.br');
    create.mockResolvedValueOnce(first).mockResolvedValueOnce(final('invented.com'));
    await expect(interpretAttendeeSearch('Acme employees', lookup)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('caps vocabulary and marks truncation without returning full collections', async () => {
    await db.collection('attendees').insertMany(Array.from({ length: 50 }, (_, i) => ({ company: `Acme ${i}`, jobTitle: `Engineer ${i}`, emails: [] })));
    const vocabulary = await lookupAttendeeSearchVocabulary({ affiliations: ['Acme'], titles: ['Engineer'], locations: [] });
    expect(vocabulary.affiliations.companies).toHaveLength(30);
    expect(vocabulary.titles).toHaveLength(40);
    expect(vocabulary.limits.truncated).toBe(true);
  });
});
