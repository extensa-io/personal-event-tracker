import Link from 'next/link';
import { AttendeeHistoryRecord } from '@/server/repositories/attendeeDirectoryRepository';
import { IAttendee } from '@/server/models/attendee';

export function AttendeeProfile({ attendee, history, mergedFrom, backHref = '/attendees' }: { attendee: IAttendee; history: AttendeeHistoryRecord[]; mergedFrom?: string; backHref?: string }) {
  return <div className="space-y-6">
    <Link href={backHref} className="text-sm text-mongodb-forest underline">← Back to attendees</Link>
    {mergedFrom && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This profile was merged. You’re viewing the current attendee profile.</p>}
    <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm sm:p-8">
      <h1 className="break-words text-3xl font-bold text-mongodb-evergreen">{attendee.name || 'Unknown name'}</h1>
      <p className="mt-2 break-all text-mongodb-slate">{attendee.emails?.length ? attendee.emails.join(' · ') : 'No email recorded'}</p>
      {(attendee.company || attendee.jobTitle) && <p className="mt-1 text-sm text-mongodb-slate">{[attendee.jobTitle, attendee.company].filter(Boolean).join(' · ')}</p>}
    </section>
    <section>
      <h2 className="mb-3 text-xl font-semibold text-mongodb-evergreen">Event and badge history</h2>
      <p className="mb-4 text-sm text-mongodb-slate">Badge-link usage does not by itself confirm attendance. Legacy roster sources may be unknown.</p>
      {history.length === 0 ? <div className="rounded-xl bg-white p-8 text-center text-mongodb-slate">No event history is currently available.</div> : <ol className="space-y-3">
        {history.map(item => <li key={item.eventId} className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <Link href={`/events/${item.eventId}`} className="font-semibold text-mongodb-forest underline">{item.eventName}</Link>
          <p className="mt-1 text-sm text-mongodb-slate">{[item.date, item.fiscalYear, item.city, item.region].filter(Boolean).join(' · ') || 'Date/location not recorded'}</p>
          <p className="mt-3 text-sm text-mongodb-evergreen">Participation: <strong>{item.participation === 'confirmed' ? 'Confirmed roster participation' : item.participation === 'badge-derived' ? 'Badge-derived roster; attendance not independently confirmed' : item.participation === 'unknown' ? 'Roster exists; source unknown' : 'Not confirmed on this event roster'}</strong></p>
          <p className="mt-1 text-sm text-mongodb-evergreen">Badge link usage: <strong>{item.badgeUsage ? 'Recorded' : 'None recorded'}</strong>{item.badges.length > 0 && ` — ${item.badges.join(', ')}`}</p>
        </li>)}
      </ol>}
    </section>
  </div>;
}
