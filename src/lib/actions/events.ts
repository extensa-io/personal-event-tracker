'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';

export type EventFormData = {
  name: string;
  type: string;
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
      badged: number;
    };
    reviews: {
      attendee: { name: string; email: string; company: string };
      text: string;
    }[];
  };
  files?: { name: string; link: string }[];
  sessions?: {
    presentation: { name: string };
    presenter: { name: string; role: string };
    link: string;
    badges: unknown[];
  }[];
};

export async function createEvent(data: EventFormData) {
  const db = await getDb();

  const event = {
    ...data,
    report: data.report || {
      nps: 0,
      csat: 0,
      betterEquipped: 0,
      attendees: { total: 0, badged: 0 },
      reviews: [],
    },
    files: data.files || [],
    sessions: data.sessions || [],
  };

  await db.collection('events').insertOne(event);

  revalidatePath('/');
  redirect('/');
}

export async function updateEvent(id: string, data: EventFormData) {
  const db = await getDb();

  await db.collection('events').updateOne(
    { _id: new ObjectId(id) },
    { $set: data }
  );

  revalidatePath('/');
  revalidatePath(`/events/${id}`);
  redirect('/');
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

  return {
    ...event,
    _id: event._id.toString(),
  };
}
