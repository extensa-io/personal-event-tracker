import Link from 'next/link';
import { AttendeeDirectoryResult } from '@/server/repositories/attendeeDirectoryRepository';
import { AttendeeSearchForm } from './AttendeeSearchForm';
import { AttendeeSearchQuery } from '@/lib/attendeeSearch';

function pageHref(query: string, page: number, specification?: string, mode?: string) {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  params.set('page', String(page));
  if (specification) params.set('spec', specification);
  if (mode) params.set('mode', mode);
  return `/attendees?${params.toString()}`;
}

export function AttendeeDirectory({ result, rawQuery, parsed, searchNotice, specification, mode }: { result: AttendeeDirectoryResult; rawQuery: string; parsed: AttendeeSearchQuery; searchNotice?: string; specification?: string; mode?: string }) {
  const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize));
  const returnTo = pageHref(rawQuery, result.page, specification, mode);
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl font-bold text-mongodb-evergreen">Attendees</h1>
        <p className="mt-2 text-mongodb-slate">Search attendee profiles, confirmed event participation and recorded badge usage.</p>
      </header>
      <section className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6" aria-label="Attendee search">
        <AttendeeSearchForm key={`${rawQuery}:${mode ?? 'intent'}`} query={rawQuery} initialMode={mode} searchApplied={!searchNotice && parsed.interpreted.length > 0} />
        {searchNotice && <p role="alert" className="mt-3 text-sm text-amber-900">{searchNotice}</p>}
        {parsed.interpreted.length > 0 && <div className="mt-4" aria-live="polite">
          <p className="text-xs font-semibold uppercase tracking-wide text-mongodb-slate">Search interpreted as</p>
          <ul className="mt-2 flex flex-wrap gap-2">{parsed.interpreted.map(filter => <li key={filter} className="rounded-full bg-mongodb-mist px-3 py-1 text-sm text-mongodb-evergreen">{filter}</li>)}</ul>
        </div>}
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-mongodb-slate">{searchNotice ? 'Search not executed · ' : ''}{result.total.toLocaleString()} matching {result.total === 1 ? 'person' : 'people'}</p>
        <nav aria-label="Attendee directory sections" className="flex gap-3 text-sm">
          <Link href="/attendees/reviews" className="text-mongodb-forest underline">Reviews <span className="text-xs text-mongodb-slate">(read-only in this phase)</span></Link>
          <Link href="/attendees/jobs" className="text-mongodb-forest underline">Jobs <span className="text-xs text-mongodb-slate">(read-only in this phase)</span></Link>
        </nav>
      </div>
      <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
        {result.rows.length === 0 ? <p className="px-5 py-12 text-center text-mongodb-slate">{searchNotice ? 'Search has not been executed.' : 'No attendees match these interpreted filters.'}</p> : <>
          <ul className="divide-y divide-gray-100">
            {result.rows.map(person => <li key={person.id}>
              <Link href={`/attendees/${person.id}?${new URLSearchParams({ returnTo })}`} className="block px-4 py-4 hover:bg-gray-50 focus:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-mongodb-green sm:px-6">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                  <div className="min-w-0">
                    <h2 className="font-semibold text-mongodb-evergreen">{person.name || 'Unknown name'}</h2>
                    <p className="mt-1 break-all text-sm text-mongodb-slate">{person.emails.length ? person.emails.join(' · ') : 'No email recorded'}</p>
                    {(person.company || person.jobTitle) && <p className="mt-1 text-sm text-mongodb-slate">{[person.jobTitle, person.company].filter(Boolean).join(' · ')}</p>}
                    <p className="mt-1 text-sm text-mongodb-slate">Latest event: {person.latestEvent ? `${person.latestEvent.date ? `${person.latestEvent.date} · ` : ''}${person.latestEvent.name}` : '—'}</p>
                  </div>
                  <div className="flex shrink-0 gap-4 text-sm text-mongodb-slate">
                    <span>{person.participationCount} event{person.participationCount === 1 ? '' : 's'}</span>
                    <span>{person.badgeCount} badge{person.badgeCount === 1 ? '' : 's'}</span>
                  </div>
                </div>
              </Link>
            </li>)}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-4 py-4 sm:px-6">
            <span className="text-sm text-mongodb-slate">Page {result.page} of {pageCount}</span>
            <div className="flex gap-2">
              {result.page > 1 && <Link href={pageHref(rawQuery, result.page - 1, specification, mode)} className="rounded-lg border px-3 py-2 text-sm text-mongodb-evergreen hover:bg-gray-50">Previous</Link>}
              {result.page < pageCount && <Link href={pageHref(rawQuery, result.page + 1, specification, mode)} className="rounded-lg border px-3 py-2 text-sm text-mongodb-evergreen hover:bg-gray-50">Next</Link>}
            </div>
          </div>
        </>}
      </div>
    </div>
  );
}
