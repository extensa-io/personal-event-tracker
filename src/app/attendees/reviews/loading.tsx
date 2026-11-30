export default function LoadingReviews() {
  return <section aria-busy="true" aria-label="Loading matches" className="space-y-4">
    <h1 className="text-2xl font-bold text-mongodb-evergreen">Loading matches…</h1>
    <p className="text-sm text-mongodb-slate">Preparing names and emails for comparison.</p>
    <div className="h-48 rounded-xl bg-gray-100 animate-pulse" />
  </section>;
}
