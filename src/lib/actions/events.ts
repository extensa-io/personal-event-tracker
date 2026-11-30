'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';
import { recalculatePlansForEvent } from '@/lib/plans';
import { syncEventBadges } from '@/lib/badgeSync';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';
import { deleteEvent as deleteEventRecord } from '@/server/repositories/eventRepository';
import { auth } from '@/auth';
import { hasPermission, Permissions, type Permission } from '@/lib/permissions';

async function requireEventWrite(permission: Permission) {
  const session = await auth();
  if (!session?.user?.role || !hasPermission(session.user.role, permission)) throw new Error('Forbidden');
}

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
  await requireEventWrite(Permissions.CREATE);
  const db = await getDb();

  // Check if an event with this name already exists
  const existingEvent = await db.collection<IEvent>('events').findOne({ name: data.name });
  if (existingEvent) {
    throw new Error(`An event with the name "${data.name}" already exists. Please choose a different name.`);
  }

  // Badge data is owned by the shared sync orchestrator, not form input.
  const badgedUsers: { name: string; emails: string[]; badges: string[] }[] = [];
  const totalBadges = 0;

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

  event.report.attendees.total = resolveAttendeeTotal({ virtual: data.location.virtual, hasZoomStats: false, eventAttendees: [],
    badgedAttendees: 0, currentTotal: data.report?.attendees?.total, totalIsManual: (data.report?.attendees as { totalIsManual?: boolean })?.totalIsManual });
  const created = await db.collection('events').insertOne(event);
  await syncEventBadges(String(created.insertedId), { strict: true });

  revalidatePath('/');
  redirect('/');
}

export async function updateEvent(id: string, data: EventFormData) {
  await requireEventWrite(Permissions.UPDATE);
  const db = await getDb();

  // Check if another event with this name already exists (excluding current event)
  const existingEvent = await db.collection<IEvent>('events').findOne({
    name: data.name,
    _id: { $ne: new ObjectId(id) }
  });
  if (existingEvent) {
    throw new Error(`An event with the name "${data.name}" already exists. Please choose a different name.`);
  }

  const currentEvent = await db.collection<IEvent>('events').findOne({ _id: new ObjectId(id) });
  if (!currentEvent) throw new Error('Event not found');
  const badgedUsers = currentEvent.badgedUsers ?? [];
  const totalBadges = currentEvent.report?.attendees?.totalBadges ?? 0;
  const badgedAttendees = currentEvent.report?.attendees?.badgedAttendees ?? 0;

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

  updatedData.report.attendees.total = resolveAttendeeTotal({ virtual: data.location.virtual, hasZoomStats: !!currentEvent?.zoomStats,
    eventAttendees: currentEvent?.eventAttendees ?? [], badgedAttendees: currentEvent?.report?.attendees?.badgedAttendees ?? 0,
    currentTotal: currentEvent?.report?.attendees?.total,
    totalIsManual: currentEvent?.report?.attendees?.totalIsManual });
  if (currentEvent?.report?.attendees?.totalIsManual) Object.assign(updatedData.report.attendees, { totalIsManual: true });
  await db.collection('events').updateOne(
    { _id: new ObjectId(id) },
    { $set: updatedData, $inc: { attendeeIdentityRevision: 1 } }
  );

  const synced = await syncEventBadges(id, { strict: true });
  if (!synced) await recalculatePlansForEvent(id);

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

export async function deleteEvent(id: string) {
  await requireEventWrite(Permissions.DELETE);
  await deleteEventRecord(id);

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
