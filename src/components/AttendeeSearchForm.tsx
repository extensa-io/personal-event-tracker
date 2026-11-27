export function AttendeeSearchForm({ query }: { query: string }) {
  return (
    <form action="/attendees" method="get" className="space-y-3">
      <label htmlFor="attendee-search" className="sr-only">Search attendees</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input id="attendee-search" name="q" type="search" defaultValue={query} maxLength={200}
          placeholder="Try “RBC employees” or “people with more than 2 badges in LATAM FY27”"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm text-mongodb-evergreen shadow-sm focus:border-mongodb-forest focus:outline-none focus:ring-2 focus:ring-mongodb-green/40" />
        <button type="submit" className="rounded-lg bg-mongodb-green px-5 py-3 font-medium text-mongodb-evergreen hover:bg-mongodb-green/90">Search</button>
      </div>
    </form>
  );
}
