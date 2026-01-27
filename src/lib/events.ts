import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';

export async function getEventsByFiscalYear(
  fiscalYear: string,
  quarter?: string
): Promise<WithId<IEvent>[]> {
  const db = await getDb();

  const filter: Record<string, string> = {
    'period.fiscalYear': fiscalYear,
  };

  if (quarter && quarter !== 'All') {
    filter['period.quarter'] = quarter;
  }

  return db
    .collection<IEvent>('events')
    .find(filter)
    .sort({ 'period.date': -1 })
    .toArray();
}

export async function getEventById(id: string): Promise<WithId<IEvent> | null> {
  const db = await getDb();
  return db.collection<IEvent>('events').findOne({ _id: new ObjectId(id) });
}
