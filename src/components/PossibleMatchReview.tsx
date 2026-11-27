import Link from 'next/link';

interface Props {
  eventId: string;
  matches: { badgedUserName: string; badgedUserEmails: string[]; badges: string[]; attendeeId: string; attendeeName: string; attendeeEmail: string; confidence: number }[];
  canEdit: boolean;
}
/** Compatibility presentation; identity decisions now require global review previews. */
export function PossibleMatchReview({ eventId, matches }: Props) {
  return <div className="rounded-lg border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-900">
    <p>{matches.length} possible badge-earner matches need review. Similarity is not identity proof.</p>
    <Link href={`/attendees/reviews?eventId=${eventId}`} className="underline">Review evidence and choose a global or event-only decision</Link>
  </div>;
}
