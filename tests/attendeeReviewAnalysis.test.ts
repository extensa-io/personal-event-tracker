import { describe, expect, it } from 'vitest';
import { buildReviewAnalysisInput, validateReviewAnalysis } from '@/lib/attendees/reviewAnalysis';
import type { ReviewCase } from '@/server/models/attendeeReview';
const item: ReviewCase = { key: 'private', kind: 'ownership-conflict', name: 'Synthetic Name', emails: ['private-local@source.example'], badges: [],
  candidates: [{ id: 'abcdefabcdefabcdefabcdef', name: 'Synthetic Name', emails: ['private-local@candidate.example'], company: 'Private company', onRoster: true, evidence: ['Exact normalized name — not proof of identity'] }], candidateLimitReached: false, fingerprint: 'private-source', priority: 100, warnings: [] };
const input = buildReviewAnalysisInput(item);
const suggestion = { decision: 'insufficient-evidence', candidate: 'c1', rationale: 'Name equality alone is insufficient; domain ownership is not proof.', evidenceIds: ['e1', 'e3'], contradictionIds: [], confidence: 'low' };
describe('AI analysis boundary (not a configured executor)', () => {
  it('minimizes private evidence and audits versions', () => {
    const serialized = JSON.stringify(input);
    expect(serialized).not.toContain('private-local');
    expect(serialized).not.toContain(item.candidates[0].id);
    expect(serialized).not.toContain('Private company');
    expect(serialized).not.toContain('private-source');
    expect(input.promptVersion).toBeTruthy();
    expect(input.candidateVersion).toBeTruthy();
  });
  it('accepts cited advisory suggestions without any mutation output', () => {
    expect(validateReviewAnalysis([suggestion], input)).toEqual([suggestion]);
  });
  it.each([
    { ...suggestion, merge: true }, { ...suggestion, candidate: 'invented' },
    { ...suggestion, evidenceIds: ['invented'] }, { ...suggestion, rationale: 'private@example.com' },
    { ...suggestion, decision: 'approve' }, { ...suggestion, confidence: 0.99 },
  ])('refuses invalid/invented/private output %#', value => {
    expect(() => validateReviewAnalysis([value], input)).toThrow();
  });
  it('requires complete bounded alternatives', () => {
    expect(() => buildReviewAnalysisInput({ ...item, candidateLimitReached: true })).toThrow();
    const multiple = buildReviewAnalysisInput({ ...item, candidates: [...item.candidates, { ...item.candidates[0], id: 'other' }] });
    expect(() => validateReviewAnalysis([suggestion], multiple)).toThrow('All competing');
  });
  it('rejects cross-candidate citations', () => {
    const multiple = buildReviewAnalysisInput({ ...item, candidates: [...item.candidates, { ...item.candidates[0], id: 'other' }] });
    const foreign = multiple.evidence.find(item => item.candidate === 'c2')!.id;
    expect(() => validateReviewAnalysis([{ ...suggestion, evidenceIds: [foreign] }], multiple)).toThrow('references');
  });
});
