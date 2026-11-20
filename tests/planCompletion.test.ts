import { describe, expect, it } from 'vitest';
import { ObjectId, type WithId } from 'mongodb';
import { computePlanCompletion } from '@/lib/plan-completion';
import { buildReportHtml } from '@/lib/plan-report';
import type { IEvent } from '@/server/models/event';
import type { IPlanAttendee } from '@/server/models/enablementPlan';

function event(badgeNames: string[]): WithId<IEvent> {
  return {
    _id: new ObjectId(),
    sessions: badgeNames.map(name => ({ badges: [{ name, link: 'https://skills.example/badge', totalEarned: 0 }] })),
  } as WithId<IEvent>;
}

function attendee(events: WithId<IEvent>[], badges: string[], score = 7): IPlanAttendee {
  return {
    attendeeId: new ObjectId(), name: 'Test Attendee', email: 'test@example.com',
    eventIds: events.map(e => e._id), badges, score, hybrid: false,
  };
}

describe('plan completion', () => {
  it('requires all events AND all badges, giving 7 points for two of each', () => {
    const events = [event(['Vector Search']), event(['RAG'])];
    const attendees = [
      attendee(events, ['Vector Search', 'RAG']),
      attendee(events, ['Vector Search']),
      attendee([events[0]], ['Vector Search', 'RAG']),
      attendee(events, []),
    ];
    expect(computePlanCompletion(events, attendees)).toEqual({
      count: 1, eventCount: 2, badgeCount: 2, score: 7,
    });
  });

  it('checks identities rather than counts or a stored score', () => {
    const events = [event(['Vector Search']), event(['RAG'])];
    const unrelatedEvent = event(['Other']);
    expect(computePlanCompletion(events, [
      attendee(events, ['Vector Search', 'Other']),
      attendee([events[0], unrelatedEvent], ['Vector Search', 'RAG']),
    ]).count).toBe(0);
    // A stale score does not prevent an otherwise complete attendee counting.
    expect(computePlanCompletion(events, [attendee(events, ['Vector Search', 'RAG'], 0)]).count).toBe(1);
  });

  it('deduplicates badge names across sessions/events and attendee identities', () => {
    const events = [event(['Vector Search', 'Vector Search']), event(['Vector Search'])];
    const person = attendee(events, ['Vector Search']);
    expect(computePlanCompletion(events, [person, person])).toEqual({
      count: 1, eventCount: 2, badgeCount: 1, score: 6,
    });
  });

  it('requires configured badges even when nobody has earned them', () => {
    const events = [event(['Vector Search', 'Un-earned badge'])];
    expect(computePlanCompletion(events, [attendee(events, ['Vector Search'])])).toEqual({
      count: 0, eventCount: 1, badgeCount: 2, score: 6,
    });
  });

  it('does not count completers for empty plans or plans without badges', () => {
    expect(computePlanCompletion([], [attendee([], [])]).count).toBe(0);
    const events = [event([])];
    expect(computePlanCompletion(events, [attendee(events, [])]).count).toBe(0);
  });

  it.each([false, true])('renders the completion summary with includeAttendees=%s', includeAttendees => {
    const html = buildReportHtml('Plan', 'Today', 0, 0, [], [], includeAttendees, [], [], {
      count: 42, eventCount: 2, badgeCount: 2, score: 7,
    });
    expect(html).toContain('<div class="stat-value">42</div>');
    expect(html).toContain('All events + all badges');
    expect(html).toContain('Attended all 2 events and earned all 2 unique badges');
    expect(html).not.toContain('7 points');
  });

  it('explains when completion cannot be calculated without badges', () => {
    const html = buildReportHtml('Plan', 'Today', 0, 0, [], [], false, [], [], {
      count: 0, eventCount: 1, badgeCount: 0, score: 2,
    });
    expect(html).toContain('Completion requires at least one event and one configured badge.');
  });
});
