import { createHash } from 'node:crypto';
import type { IAttendee } from '@/server/models/attendee';
import type { IEvent } from '@/server/models/event';
import type { ReviewCase, ReviewCandidate } from '@/server/models/attendeeReview';

export const reviewDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const reviewEmails = (emails: string[]) => [...new Set(emails.map(email => email.trim().toLowerCase()).filter(Boolean))].sort();
const tokens = (name: string): string[] => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const normalizedName = (name: string) => tokens(name).join(' ');

/** Dismissals concern the compared identities, not event counters/revisions.
 * Derivable from old saved cases too, so existing dismissals remain effective. */
export function duplicateDismissalDigest(item: ReviewCase): string {
  return reviewDigest({
    name: normalizedName(item.name), emails: reviewEmails(item.emails),
    candidates: item.candidates.map(candidate => ({
      id: candidate.id, name: normalizedName(candidate.name), emails: reviewEmails(candidate.emails),
      // Genuine ownership conflicts can reopen a dismissal; roster membership,
      // display metadata, badge counts and revision bumps cannot.
      ownership: candidate.evidence.filter(value => value === 'Recorded review candidate/competing owner' || value.startsWith('Exact observed')).sort(),
    })).sort((a, b) => a.id.localeCompare(b.id)),
  });
}

export function reviewEventObservations(event: IEvent) {
  return [
    ...(event.badgeEmailConflicts ?? []).map(row => ({ ...row, kind: 'ownership-conflict' as const, explicit: row.conflicts.map(conflict => conflict.ownedBy) })),
    ...(event.possibleMatches ?? []).map(row => ({ name: row.badgedUserName, emails: row.badgedUserEmails, badges: row.badges, kind: 'uncertain-identity' as const, explicit: [] as string[] })),
    ...(event.unlinkedEarners ?? []).map(row => ({ ...row, kind: 'uncertain-identity' as const, explicit: [] as string[] })),
    ...(event.badgeDuplicateReviewGroups ?? []).flatMap(group => group.earners.map(earner => ({ ...earner, kind: 'ownership-conflict' as const, explicit: [] as string[] }))),
  ];
}

/** Suggestions only. No fuzzy alias ownership or inferred attendance. */
export function buildReviewCases(events: IEvent[], profiles: IAttendee[], options: { includeProfileDuplicates?: boolean } = {}): ReviewCase[] {
  const active = profiles.filter(profile => profile.status !== 'merged');
  const byId = new Map(active.map(profile => [profile._id!.toHexString(), profile]));
  const cases = new Map<string, ReviewCase>();
  // Normalize profile names once, not once per badge observation × profile.
  const profileNames = new Map(active.map(profile => [profile._id!.toHexString(), {
    normalized: new Set([profile.name, ...(profile.nameVariants ?? [])].map(normalizedName)),
    emails: reviewEmails(profile.emails),
  }]));
  // Candidate indexes avoid an all-profile scan for every event observation.
  const byEmail = new Map<string, Set<string>>(), byName = new Map<string, Set<string>>();
  const index = (map: Map<string, Set<string>>, key: string, id: string) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(id);
  };
  for (const [id, names] of profileNames) {
    for (const email of names.emails) index(byEmail, email, id);
    for (const name of names.normalized) index(byName, name, id);
  }
  for (const event of events) {
    const eventId = event._id!.toHexString();
    const roster = new Set((event.eventAttendees ?? []).map(row => row.attendeeId.toString()));
    const observations = reviewEventObservations(event);
    for (const row of observations) {
      const emails: string[] = reviewEmails(row.emails);
      const key = `event:${eventId}:${reviewDigest(emails.length ? emails : [row.name, row.badges])}`;
      const prior = cases.get(key);
      // Repeated source observations may add recorded references, but must not
      // promote earlier name-only suggestions into explicit competing owners.
      const explicit = new Set([...row.explicit, ...(prior?.candidates
        .filter(candidate => candidate.evidence.includes('Recorded review candidate/competing owner'))
        .map(candidate => candidate.id) ?? [])]);
      const ranked: { profile: IAttendee; evidence: string[]; rank: number }[] = [];
      const observedName = normalizedName(row.name);
      const candidateIds = new Set(explicit);
      for (const email of emails) for (const id of byEmail.get(email) ?? []) candidateIds.add(id);
      if (tokens(row.name).length >= 2) for (const id of byName.get(observedName) ?? []) candidateIds.add(id);
      for (const id of candidateIds) {
        const profile = byId.get(id);
        if (!profile) continue;
        const evidence: string[] = [];
        if (explicit.has(id)) evidence.push('Recorded review candidate/competing owner');
        const names = profileNames.get(id)!;
        if (names.emails.some(email => emails.includes(email))) evidence.push('Exact observed email owner (identity evidence, not attendance)');
        const exactName = !!observedName && names.normalized.has(observedName);
        // A full name is a suggestion only; shared first names or surname
        // fragments and legacy fuzzy roster targets are not identity evidence.
        if (exactName && tokens(row.name).length >= 2) evidence.push('Exact normalized name — not proof of identity');
        if (!evidence.length) continue;
        ranked.push({ profile, evidence, rank: (explicit.has(id) ? 100 : 0) + (evidence.some(item => item.startsWith('Exact observed')) ? 90 : 0) + (exactName ? 20 : 0) });
      }
      ranked.sort((a, b) => b.rank - a.rank || a.profile._id!.toHexString().localeCompare(b.profile._id!.toHexString()));
      // Explicit competing owners are never dropped by the suggestion cap.
      const chosen = ranked.filter((item, index) => index < 12 || explicit.has(item.profile._id!.toHexString()));
      const candidates: ReviewCandidate[] = chosen.map(({ profile, evidence }) => ({
        id: profile._id!.toHexString(), name: profile.name, emails: reviewEmails(profile.emails), company: profile.company,
        onRoster: roster.has(profile._id!.toHexString()), evidence,
      }));
      const missing = [...explicit].filter(id => !byId.has(id));
      const kind = prior?.kind === 'ownership-conflict' ? prior.kind : row.kind;
      const value = { key, kind, eventId, eventName: event.name, name: row.name, emails, badges: [...new Set([...(prior?.badges ?? []), ...row.badges])].sort(), candidates,
        candidateLimitReached: chosen.length < ranked.length, priority: kind === 'ownership-conflict' ? 100 : ranked[0]?.rank ?? 0,
        warnings: [...(missing.length ? ['A referenced profile is missing or merged; resolve before global approval.'] : []), 'Badge-link usage does not confirm event attendance.'],
      };
      cases.set(key, { ...value, fingerprint: reviewDigest({ value, revision: event.attendeeIdentityRevision ?? 0, roster: [...roster].sort(), assignments: event.badgeEarnerAssignments ?? [], rejections: event.rejectedMatches ?? [], profiles: chosen.map(item => [item.profile._id, item.profile.revision ?? 0, item.profile.emails, item.profile.name]) }) });
    }
  }
  if (options.includeProfileDuplicates === false) return [...cases.values()].sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key));
  // Indexed-by-name blocking prevents all-pairs similarity comparisons.
  const nameBuckets = new Map<string, IAttendee[]>();
  for (const profile of active) {
    const name = normalizedName(profile.name);
    if (tokens(profile.name).length < 2) continue;
    nameBuckets.set(name, [...(nameBuckets.get(name) ?? []), profile]);
  }
  for (const bucket of nameBuckets.values()) {
    if (bucket.length < 2) continue;
    bucket.sort((a, b) => a._id!.toHexString().localeCompare(b._id!.toHexString()));
    // Each profile remains discoverable, even in a large common-name bucket.
    for (let offset = 0; offset < bucket.length; offset += 11) {
      const selected = [bucket[0], ...bucket.slice(Math.max(1, offset), offset + 12)].filter((item, index, array) => array.indexOf(item) === index);
      if (selected.length < 2) continue;
      const key = `profiles:${reviewDigest(selected.map(profile => profile._id!.toHexString()))}`;
      const value = { key, kind: 'duplicate-profile' as const, name: selected[0].name, emails: [] as string[], badges: [] as string[],
        candidates: selected.map(profile => ({ id: profile._id!.toHexString(), name: profile.name, emails: reviewEmails(profile.emails), company: profile.company, onRoster: false, evidence: ['Exact normalized name — common names may belong to different people'] })),
        candidateLimitReached: bucket.length > 12, priority: 20, warnings: ['Name equality is a suggestion, never automatic same-person proof.'],
      };
      cases.set(key, { ...value, fingerprint: reviewDigest({ value, revisions: selected.map(profile => profile.revision ?? 0) }) });
    }
  }
  return [...cases.values()].sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key));
}
