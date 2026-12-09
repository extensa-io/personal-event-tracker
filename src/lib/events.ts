import { WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IEvent } from '@/server/models/event';
import { canonicalAuthorityEnabled, readCanonicalScope, eventsFromCanonicalSnapshot } from '@/lib/attendees/authority';
import { findEventById } from '@/server/repositories/eventRepository';

export async function getEventsByFiscalYear(
  fiscalYear: string,
  quarter?: string,
  eventType?: string
): Promise<WithId<IEvent>[]> {
  const db = await getDb();

  const filter: Record<string, string> = {
    'period.fiscalYear': fiscalYear,
  };

  if (quarter && quarter !== 'All') {
    filter['period.quarter'] = quarter;
  }

  if (eventType && eventType !== 'All') filter.type = eventType;

  if (canonicalAuthorityEnabled()) return eventsFromCanonicalSnapshot<WithId<IEvent>>(await readCanonicalScope(filter))
    .sort((a, b) => (b.period?.date ?? '').localeCompare(a.period?.date ?? ''));
  return db
    .collection<IEvent>('events')
    .find(filter)
    .sort({ 'period.date': -1 })
    .toArray();
}

export async function getEventById(id: string): Promise<WithId<IEvent> | null> {
  return findEventById(id);
}
