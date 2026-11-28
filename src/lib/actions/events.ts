'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';
import { getBadgeStatsByUrls } from '@/server/repositories/skillsRepository';
import { recalculatePlansForEvent } from '@/lib/plans';

export type EventFormData = {
  name: string;
  type: string;
  status: string;
  duration?: {
    hours: number;
    minutes: number;
  };
  location: {
    virtual: boolean;
    city: string;
    country: string;
    region: string;
  };
  language: string;
  period: {
    date: string;
    fiscalYear: string;
    quarter: string;
  };
  landingPage: string;
  report?: {
    nps: number;
    csat: number;
    betterEquipped: number;
    attendees: {
      total: number;
      badgedAttendees: number;
    };
    reviews: {
      attendee: { name: string; email: string; company: string };
      text: string;
      sourceText?: string;
      sessionTitle?: string;
    }[];
    insights: {
      name: string;
      email: string;
      text: string;
      evidenceCount?: number;
      category?: 'strength' | 'improvement';
    }[];
  };
  files?: { name: string; link: string }[];
  sessions?: {
    _id?: string;
    presentation: { _id?: string; name: string };
    presenter: { _id?: string; name: string; role: string };
    link: string;
    badges: unknown[];
  }[];
};

export async function createEvent(data: EventFormData) {
  const db = await getDb();

  // Check if an event with this name already exists
  const existingEvent = await db.collection<IEvent>('events').findOne({ name: data.name });
  if (existingEvent) {
    throw new Error(`An event with the name "${data.name}" already exists. Please choose a different name.`);
  }

  // Collect badge links from all sessions and fetch stats from skills DB
  const badgeLinks = collectBadgeLinks(data.sessions || []);
  let badgedUsers: { name: string; emails: string[]; badges: string[] }[] = [];

  if (badgeLinks.length > 0) {
    try {
      const stats = await getBadgeStatsByUrls(badgeLinks);
      badgedUsers = stats.badgedUsers;
      // Update badge name and totalEarned from skills DB
      const badgeLookup = new Map(stats.badges.map(b => [b.link, { totalEarned: b.totalEarned, name: b.name }]));
      for (const session of data.sessions || []) {
        session.badges = (session.badges as { name: string; link: string; totalEarned: number }[]).map(badge => {
          const updated = badge.link ? badgeLookup.get(badge.link) : undefined;
          return { ...badge, ...(updated ? { name: updated.name, totalEarned: updated.totalEarned } : {}) };
        });
      }
    } catch (err) {
      console.error('[createEvent] Skills DB fetch failed:', err);
    }
  }

  // Calculate total badges from all sessions
  const totalBadges = (data.sessions || []).reduce((sum, session) => {
    const sessionBadges = (session.badges as { totalEarned?: number }[]).reduce(
      (badgeSum, badge) => badgeSum + (badge.totalEarned || 0),
      0
    );
    return sum + sessionBadges;
  }, 0);

  const event = {
    ...data,
    attendeeListSource: 'no-roster' as const,
    attendeeListImported: false,
    report: {
      ...(data.report || {
        nps: 0,
        csat: 0,
        betterEquipped: 0,
        attendees: { total: 0, badgedAttendees: 0 },
        reviews: [],
      }),
      attendees: {
        ...(data.report?.attendees || { total: 0, badgedAttendees: 0 }),
        badgedAttendees: badgedUsers.length || (data.report?.attendees?.badgedAttendees || 0),
        totalBadges,
      },
    },
    files: data.files || [],
    sessions: normalizeSessionPresentations(data.sessions) || [],
    badgedUsers: badgedUsers.length > 0 ? badgedUsers : undefined,
  };

  await db.collection('events').insertOne(event);

  revalidatePath('/');
  redirect('/');
}

export async function updateEvent(id: string, data: EventFormData) {
  const db = await getDb();

  // Check if another event with this name already exists (excluding current event)
  const existingEvent = await db.collection<IEvent>('events').findOne({
    name: data.name,
    _id: { $ne: new ObjectId(id) }
  });
  if (existingEvent) {
    throw new Error(`An event with the name "${data.name}" already exists. Please choose a different name.`);
  }

  // Collect badge links from all sessions and fetch stats from skills DB
  const badgeLinks = collectBadgeLinks(data.sessions || []);
  let badgedUsers: { name: string; emails: string[]; badges: string[] }[] = [];

  if (badgeLinks.length > 0) {
    try {
      const stats = await getBadgeStatsByUrls(badgeLinks);
      badgedUsers = stats.badgedUsers;
      // Update badge name and totalEarned from skills DB
      const badgeLookup = new Map(stats.badges.map(b => [b.link, { totalEarned: b.totalEarned, name: b.name }]));
      for (const session of data.sessions || []) {
        session.badges = (session.badges as { name: string; link: string; totalEarned: number }[]).map(badge => {
          const updated = badge.link ? badgeLookup.get(badge.link) : undefined;
          return { ...badge, ...(updated ? { name: updated.name, totalEarned: updated.totalEarned } : {}) };
        });
      }
    } catch (err) {
      console.error('[updateEvent] Skills DB fetch failed:', err);
    }
  }

  // Calculate total badges from all sessions
  const totalBadges = (data.sessions || []).reduce((sum, session) => {
    const sessionBadges = (session.badges as { totalEarned?: number }[]).reduce(
      (badgeSum, badge) => badgeSum + (badge.totalEarned || 0),
      0
    );
    return sum + sessionBadges;
  }, 0);

  // If the event already has checked-in attendees, badgedAttendees = intersection count
  const currentEvent = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(id) });
  let badgedAttendees = badgedUsers.length || (data.report?.attendees?.badgedAttendees || 0);
  if (badgedUsers.length > 0 && currentEvent?.eventAttendees?.length) {
    const { recalculateEngagementFromBadges } = await import('@/server/repositories/attendeeRepository');
    const recalculated = await recalculateEngagementFromBadges(currentEvent.eventAttendees, badgedUsers);
    badgedAttendees = recalculated.filter(a => a.engagement === 'premium').length;
  }

  const updatedData = {
    ...data,
    attendeeListSource: currentEvent?.attendeeListSource ?? (currentEvent?.attendeeListImported === true || currentEvent?.zoomStats ? 'imported' : currentEvent?.attendeeListImported === false ? 'badge-derived' : undefined),
    attendeeListImported: currentEvent?.attendeeListImported,
    badgeEarnerAssignments: currentEvent?.badgeEarnerAssignments ?? [],
    sessions: normalizeSessionPresentations(data.sessions) || [],
    report: {
      ...(data.report || {
        nps: 0,
        csat: 0,
        betterEquipped: 0,
        attendees: { total: 0, badgedAttendees: 0 },
        reviews: [],
      }),
      attendees: {
        ...(data.report?.attendees || { total: 0, badgedAttendees: 0 }),
        badgedAttendees,
        totalBadges,
      },
    },
    badgedUsers: badgedUsers.length > 0 ? badgedUsers : undefined,
  };

  await db.collection('events').updateOne(
    { _id: new ObjectId(id) },
    { $set: updatedData }
  );

  // Cascade to plans
  await recalculatePlansForEvent(id);

  revalidatePath('/');
  revalidatePath(`/events/${id}`);
  redirect('/');
}

// Converts the string _ids that arrive from the form into ObjectId, for both the
// presentation and presenter catalog links, so the session keeps its references.
function normalizeSessionPresentations(sessions: EventFormData['sessions']): EventFormData['sessions'] {
  if (!sessions) return sessions;
  return sessions.map(s => ({
    ...s,
    _id: (s._id ? new ObjectId(s._id) : new ObjectId()) as unknown as string,
    presentation: {
      ...s.presentation,
      ...(s.presentation._id ? { _id: new ObjectId(s.presentation._id) as unknown as string } : {}),
    },
    presenter: {
      ...s.presenter,
      ...(s.presenter._id ? { _id: new ObjectId(s.presenter._id) as unknown as string } : {}),
    },
  }));
}

function collectBadgeLinks(sessions: EventFormData['sessions']): { name: string; link: string }[] {
  const links: { name: string; link: string }[] = [];
  for (const session of sessions || []) {
    for (const badge of session.badges as { name: string; link: string }[]) {
      if (badge.link) {
        links.push({ name: badge.name, link: badge.link });
      }
    }
  }
  return links;
}

export async function deleteEvent(id: string) {
  const db = await getDb();

  await db.collection('events').deleteOne({ _id: new ObjectId(id) });

  revalidatePath('/');
  return { success: true };
}

export async function getEventById(id: string) {
  const db = await getDb();
  const event = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(id) });

  if (!event) return null;

  const eventAttendees = (event.eventAttendees ?? []).map(row => ({
    attendeeId: row.attendeeId.toString(),
    engagement: row.engagement,
  }));

  const sessions = (event.sessions || []).map(s => ({
    ...s,
    _id: s._id ? s._id.toString() : undefined,
    presentation: s.presentation
      ? {
          ...s.presentation,
          _id: s.presentation._id ? s.presentation._id.toString() : undefined,
        }
      : s.presentation,
    presenter: s.presenter
      ? {
          ...s.presenter,
          _id: s.presenter._id ? s.presenter._id.toString() : undefined,
        }
      : s.presenter,
  }));

  return {
    ...event,
    _id: event._id.toString(),
    eventAttendees,
    sessions,
  };
}
