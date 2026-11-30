import { randomBytes } from 'crypto';
import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEnablementPlan, IPlanAttendee, IPlanStats } from '@/server/models/enablementPlan';
import { IEvent } from '@/server/models/event';
import { IAttendee } from '@/server/models/attendee';
import { canonicalAuthorityEnabled, canonicalizeEvents, canonicalScopeAttendees, readCanonicalScope, requireCanonicalReady, eventsFromCanonicalSnapshot, attendeesFromCanonicalSnapshot } from '@/lib/attendees/authority';

const COLLECTION = 'enablementPlans';

export async function getAllPlans(): Promise<WithId<IEnablementPlan>[]> {
  const db = await getDb();
  return db.collection<IEnablementPlan>(COLLECTION).find().sort({ createdAt: -1 }).toArray();
}

export async function getPlanById(id: string): Promise<WithId<IEnablementPlan> | null> {
  const db = await getDb();
  const plan = await db.collection<IEnablementPlan>(COLLECTION).findOne({ _id: new ObjectId(id) });
  if (plan && canonicalAuthorityEnabled()) plan.planAttendees = await canonicalScopeAttendees(plan.eventIds);
  return plan;
}

/** Plan metadata, membership, people and metrics captured in the same transaction. */
export async function getCanonicalPlanView(id: string) {
  const snapshot = await readCanonicalScope({}, undefined, undefined, { type: 'custom', planIds: [new ObjectId(id)], eventIds: [] });
  const plan = snapshot.plans.find(p => String(p._id) === id)!;
  return { plan: { ...plan, planAttendees: attendeesFromCanonicalSnapshot(snapshot) }, snapshot,
    events: eventsFromCanonicalSnapshot<WithId<IEvent>>(snapshot), metrics: snapshot.metrics };
}

export async function getOrCreateReportToken(id: string): Promise<string> {
  const db = await getDb();
  const plan = await db.collection<IEnablementPlan>(COLLECTION).findOne({ _id: new ObjectId(id) });
  if (!plan) throw new Error('Plan not found');
  if (plan.reportToken) return plan.reportToken;
  const token = randomBytes(32).toString('hex');
  await db.collection<IEnablementPlan>(COLLECTION).updateOne(
    { _id: new ObjectId(id) },
    { $set: { reportToken: token } }
  );
  return token;
}

export async function getEventsForPlan(plan: WithId<IEnablementPlan>): Promise<WithId<IEvent>[]> {
  const db = await getDb();
  return canonicalizeEvents(await db.collection<IEvent>('events').find({ _id: { $in: plan.eventIds } }).sort({ 'period.date': -1 }).toArray());
}

export async function getUnassignedEvents(): Promise<WithId<IEvent>[]> {
  const db = await getDb();
  const plans = await db.collection<IEnablementPlan>(COLLECTION).find().toArray();
  const assignedIds = plans.flatMap(p => p.eventIds);
  return db.collection<IEvent>('events')
    .find(assignedIds.length > 0 ? { _id: { $nin: assignedIds } } : {})
    .sort({ 'period.date': -1 })
    .toArray();
}

export interface PlanWithStats {
  _id: string;
  name: string;
  eventCount: number;
  events: {
    _id: string;
    name: string;
    status: string;
    period: { date: string; fiscalYear: string; quarter: string };
    location: { virtual?: boolean; city: string; country: string };
    stats: { totalAttendees: number; badgedAttendees: number; totalBadges: number; badgesByAttendees: number };
  }[];
  stats: {
    totalAttendees: number;
    badgedAttendees: number;
    totalBadges: number;
    badgesByAttendees: number;
  };
}

export async function getPlansWithStats(): Promise<PlanWithStats[]> {
  const plans = await getAllPlans();
  const db = await getDb();

  const results: PlanWithStats[] = [];

  for (const plan of plans) {
    const canonical = canonicalAuthorityEnabled() ? await readCanonicalScope({ _id: { $in: plan.eventIds } }) : null;
    if (canonical) requireCanonicalReady(canonical.projections);
    const events = canonical ? eventsFromCanonicalSnapshot<WithId<IEvent>>(canonical) : await db.collection<IEvent>('events')
      .find({ _id: { $in: plan.eventIds } }).sort({ 'period.date': 1 }).toArray();

    results.push({
      _id: plan._id.toString(),
      name: plan.name,
      eventCount: events.length,
      events: events.map(e => ({
        _id: e._id.toString(),
        name: e.name,
        status: e.status,
        period: e.period,
        location: { virtual: e.location.virtual, city: e.location.city, country: e.location.country },
        stats: {
          totalAttendees: e.report?.attendees?.total || 0,
          badgedAttendees: e.report?.attendees?.badgedAttendees || 0,
          totalBadges: e.report?.attendees?.totalBadges || 0,
          badgesByAttendees: e.report?.attendees?.badgesByAttendees || 0,
        },
      })),
      stats: {
        totalAttendees: canonical?.metrics.uniqueParticipants ?? (plan.planAttendees?.length || 0),
        badgedAttendees: canonical?.metrics.badgedAttendees ?? (plan.planAttendees?.filter(a => a.badges?.length > 0).length || 0),
        totalBadges: canonical?.metrics.totalBadges ?? events.reduce((sum, e) => sum + (e.report?.attendees?.totalBadges || 0), 0),
        badgesByAttendees: canonical?.metrics.badgesByAttendees ?? events.reduce((sum, e) => sum + (e.report?.attendees?.badgesByAttendees || 0), 0),
      },
    });
  }

  return results;
}

export async function recalculatePlanAttendees(planId: string | ObjectId): Promise<void> {
  const db = await getDb();
  const plan = await db.collection<IEnablementPlan>(COLLECTION).findOne({ _id: new ObjectId(planId.toString()) });
  if (!plan) return;

  const canonical = canonicalAuthorityEnabled() ? await readCanonicalScope({ _id: { $in: plan.eventIds } }) : null;
  const events = canonical ? eventsFromCanonicalSnapshot<WithId<IEvent>>(canonical) : await db.collection<IEvent>('events')
    .find({ _id: { $in: plan.eventIds } }).toArray();

  const eventIsVirtual = new Map(events.map(e => [e._id!.toString(), e.location.virtual]));

  // Collect all unique attendee IDs across all events
  const allAttendeeIdStrs = new Set<string>();
  for (const event of events) {
    for (const ea of (event.eventAttendees || [])) {
      allAttendeeIdStrs.add(ea.attendeeId.toString());
    }
  }

  const allAttendeeIds = [...allAttendeeIdStrs].map(id => new ObjectId(id));
  const attendeeDocs = allAttendeeIds.length > 0
    ? await db.collection<IAttendee>('attendees').find({ _id: { $in: allAttendeeIds } }).toArray()
    : [];

  const attendeeById = new Map(attendeeDocs.map(a => [a._id!.toString(), a]));

  // Build email → attendeeId map (attendees can have multiple emails)
  const attendeeIdByEmail = new Map<string, string>();
  for (const a of attendeeDocs) {
    for (const email of a.emails) {
      attendeeIdByEmail.set(email.toLowerCase(), a._id!.toString());
    }
  }

  // Track events attended and badges earned per attendee
  const attendeeEventIds = new Map<string, Set<string>>();
  const attendeeBadges = new Map<string, Set<string>>();

  for (const event of events) {
    const eventId = event._id!.toString();
    for (const ea of (event.eventAttendees || [])) {
      const aid = ea.attendeeId.toString();
      if (!attendeeEventIds.has(aid)) attendeeEventIds.set(aid, new Set());
      attendeeEventIds.get(aid)!.add(eventId);
    }
    const assignmentByIdentity = new Map((event.badgeEarnerAssignments ?? []).map(assignment => [
      assignment.emails.map(email => email.toLowerCase().trim()).sort().join('|'),
      assignment.attendeeId,
    ]));
    for (const bu of (event.badgedUsers || [])) {
      // Human event-scoped attribution overrides global email matching. Null
      // explicitly means this earner isn't on this event's roster.
      const identity = bu.emails.map(email => email.toLowerCase().trim()).sort().join('|');
      let aid: string | undefined;
      if (assignmentByIdentity.has(identity)) {
        aid = assignmentByIdentity.get(identity) ?? undefined;
      } else {
        // A BadgedUser may have multiple emails; find the attendee by any of them
        for (const email of bu.emails) {
          aid = attendeeIdByEmail.get(email.toLowerCase());
          if (aid) break;
        }
      }
      if (!aid || !event.eventAttendees?.some(row => row.attendeeId.toString() === aid)) continue;
      if (!attendeeBadges.has(aid)) attendeeBadges.set(aid, new Set());
      for (const badge of bu.badges) {
        attendeeBadges.get(aid)!.add(badge);
      }
    }
  }

  const planAttendees: IPlanAttendee[] = [];
  for (const [aid, eventIdSet] of attendeeEventIds) {
    const attendee = attendeeById.get(aid);
    if (!attendee) continue;

    const badges = [...(attendeeBadges.get(aid) || [])];
    const eventCount = eventIdSet.size;
    const badgeCount = badges.length;
    // 2pts for first event + 1pt per extra; 3pts for first badge + 1pt per extra
    const score = (eventCount > 0 ? 1 + eventCount : 0) + (badgeCount > 0 ? 2 + badgeCount : 0);
    const hasVirtual = [...eventIdSet].some(eid => eventIsVirtual.get(eid) === true);
    const hasInPerson = [...eventIdSet].some(eid => eventIsVirtual.get(eid) === false);

    planAttendees.push({
      attendeeId: new ObjectId(aid),
      name: attendee.name,
      email: attendee.emails[0] || '',
      eventIds: [...eventIdSet].map(id => new ObjectId(id)),
      badges,
      score,
      hybrid: hasVirtual && hasInPerson,
    });
  }

  const projectedAttendees = canonical ? attendeesFromCanonicalSnapshot(canonical) : planAttendees;
  projectedAttendees.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  // Aggregate satisfaction scores — average only events with a non-zero score.
  const avg = (vals: number[]) => vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  const npsVals = events.map(e => e.report?.nps).filter((v): v is number => typeof v === 'number' && v > 0);
  const csatVals = events.map(e => e.report?.csat).filter((v): v is number => typeof v === 'number' && v > 0);
  const beVals = events.map(e => e.report?.betterEquipped).filter((v): v is number => typeof v === 'number' && v > 0);

  const stats: IPlanStats = {
    nps: avg(npsVals),
    csat: avg(csatVals),
    betterEquipped: avg(beVals),
    npsEventCount: npsVals.length,
    csatEventCount: csatVals.length,
    betterEquippedEventCount: beVals.length,
  };

  await db.collection<IEnablementPlan>(COLLECTION).updateOne(
    { _id: plan._id },
    { $set: { planAttendees: projectedAttendees, stats } }
  );
}

export async function recalculatePlansForEvent(eventId: string): Promise<void> {
  const db = await getDb();
  const plans = await db.collection<IEnablementPlan>(COLLECTION)
    .find({ eventIds: new ObjectId(eventId) })
    .toArray();
  for (const plan of plans) {
    await recalculatePlanAttendees(plan._id!.toString());
  }
}
