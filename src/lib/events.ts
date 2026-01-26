import { WithId } from 'mongodb';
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
