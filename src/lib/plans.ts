import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEnablementPlan } from '@/server/models/enablementPlan';
import { IEvent } from '@/server/models/event';

const COLLECTION = 'enablementPlans';

export async function getAllPlans(): Promise<WithId<IEnablementPlan>[]> {
  const db = await getDb();
  return db.collection<IEnablementPlan>(COLLECTION).find().sort({ createdAt: -1 }).toArray();
}

export async function getPlanById(id: string): Promise<WithId<IEnablementPlan> | null> {
  const db = await getDb();
  return db.collection<IEnablementPlan>(COLLECTION).findOne({ _id: new ObjectId(id) });
}

export async function getEventsForPlan(plan: WithId<IEnablementPlan>): Promise<WithId<IEvent>[]> {
  const db = await getDb();
  return db.collection<IEvent>('events').find({ _id: { $in: plan.eventIds } }).sort({ 'period.date': -1 }).toArray();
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
    stats: { totalAttendees: number; badgedAttendees: number; totalBadges: number };
  }[];
  stats: {
    totalAttendees: number;
    badgedAttendees: number;
    totalBadges: number;
  };
}

export async function getPlansWithStats(): Promise<PlanWithStats[]> {
  const plans = await getAllPlans();
  const db = await getDb();

  const results: PlanWithStats[] = [];

  for (const plan of plans) {
    const events = await db.collection<IEvent>('events')
      .find({ _id: { $in: plan.eventIds } })
      .sort({ 'period.date': 1 })
      .toArray();

    // Consolidated stats: sum badges, deduplicate badged users by email
    let totalAttendees = 0;
    let totalBadges = 0;
    const uniqueBadgedEmails = new Set<string>();

    for (const event of events) {
      totalAttendees += event.report?.attendees?.total || 0;
      totalBadges += event.report?.attendees?.badges || 0;
      if (event.badgedUsers) {
        for (const user of event.badgedUsers) {
          uniqueBadgedEmails.add(user.email.toLowerCase());
        }
      }
    }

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
          badgedAttendees: e.badgedUsers?.length || 0,
          totalBadges: e.report?.attendees?.badges || 0,
        },
      })),
      stats: {
        totalAttendees,
        badgedAttendees: uniqueBadgedEmails.size,
        totalBadges,
      },
    });
  }

  return results;
}
