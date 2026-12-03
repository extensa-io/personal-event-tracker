import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { auditCanonicalInvariants } from '@/lib/attendees/invariantAudit';

type AuditInput = Parameters<typeof auditCanonicalInvariants>[0];
const empty = (): AuditInput => ({ attendees: [], events: [], identities: [], deliveries: [], participations: [], achievements: [], checkpoints: [], plans: [] });
const count = (input: AuditInput, code: string) => auditCanonicalInvariants(input).failures.find(f => f.code === code)?.count ?? 0;

describe('canonical audit reference coverage', () => {
  it('accepts an empty snapshot without database operations', () => {
    expect(auditCanonicalInvariants(empty()).passed).toBe(true);
  });
  it('checks review, plan and historical provenance attendee references, allowing redirects', () => {
    const owner = new ObjectId(), old = new ObjectId(), missing = new ObjectId();
    const input = empty();
    input.attendees = [{ _id: owner, name: 'Person', emails: [], company: '', jobTitle: '' }, { _id: old, name: 'Old', emails: [], company: '', jobTitle: '', status: 'merged', mergedInto: owner }] as AuditInput['attendees'];
    input.events = [{ _id: new ObjectId(), sessions: [], possibleMatches: [{ attendeeId: String(missing) }],
      badgeEmailConflicts: [{ attendeeId: String(owner), conflicts: [{ ownedBy: String(missing) }] }],
      badgeEarnerAssignments: [{ attendeeId: null, emails: [] }, { attendeeId: String(old), emails: [] }],
    }] as unknown as AuditInput['events'];
    input.plans = [{ _id: new ObjectId(), eventIds: [], planAttendees: [{ attendeeId: missing, eventIds: [] }] }] as unknown as AuditInput['plans'];
    input.participations = [{ attendeeId: owner, eventId: input.events[0]._id!, evidence: [{ sourceAttendeeId: old }, { sourceAttendeeId: missing }] }] as AuditInput['participations'];
    expect(count(input, 'invalid-canonical-reference')).toBe(4);
    const result = JSON.stringify(auditCanonicalInvariants(input));
    expect(result).not.toContain(String(missing));
    expect(result).not.toContain('Person');
  });
  it('checks plan membership separately from event existence', () => {
    const eventId = new ObjectId(), otherId = new ObjectId(), missing = new ObjectId();
    const input = empty();
    input.events = [{ _id: eventId, sessions: [] }, { _id: otherId, sessions: [] }] as unknown as AuditInput['events'];
    input.plans = [{ eventIds: [eventId, missing], planAttendees: [{ attendeeId: new ObjectId(), eventIds: [eventId, otherId, missing] }] }] as AuditInput['plans'];
    expect(count(input, 'dangling-plan-event')).toBe(1);
    expect(count(input, 'invalid-plan-attendee-event')).toBe(2);
  });
  it('checks orphan checkpoints, delivery references and event-specific session references', () => {
    const eventId = new ObjectId(), sessionId = new ObjectId(), missing = new ObjectId();
    const input = empty();
    input.events = [{ _id: eventId, sessions: [{ _id: sessionId }] }] as AuditInput['events'];
    input.checkpoints = [{ _id: eventId, earned: [{ deliveryId: missing, sessionIds: [sessionId, missing], ownerId: null, attributedAttendeeId: null }], issues: [] },
      { _id: missing, earned: [], issues: [] }] as unknown as AuditInput['checkpoints'];
    input.achievements = [{ attendeeId: missing, observations: [{ eventId, deliveryId: missing, sourceAttendeeId: missing, sessionIds: [missing] }] }] as AuditInput['achievements'];
    expect(count(input, 'dangling-checkpoint-event')).toBe(1);
    expect(count(input, 'dangling-checkpoint-delivery')).toBe(1);
    expect(count(input, 'dangling-history-session')).toBe(2);
    expect(count(input, 'dangling-achievement-delivery')).toBe(1);
  });
});
