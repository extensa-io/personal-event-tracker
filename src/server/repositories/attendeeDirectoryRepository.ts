import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { escapeRegex, AttendeeSearchQuery, clausePattern } from '@/lib/attendeeSearch';
import { IAttendee } from '@/server/models/attendee';
import { IEvent } from '@/server/models/event';
import { resolveCanonicalAttendeeId } from '@/server/repositories/attendeeIdentityRepository';
import { canonicalAuthorityEnabled, readCanonicalScope, requireCanonicalReady } from '@/lib/attendees/authority';
import { canonicalResolver } from '@/lib/attendees/projections';

export const ATTENDEE_PAGE_SIZE = 25;
const MAX_PAGE = 400;

export interface AttendeeDirectoryRow {
  id: string;
  name: string;
  emails: string[];
  company: string;
  jobTitle: string;
  badgeCount: number;
  participationCount: number;
  latestEvent?: { id: string; name: string; date: string } | null;
}

export interface AttendeeDirectoryResult {
  rows: AttendeeDirectoryRow[];
  total: number;
  page: number;
  pageSize: number;
}

function eventFilter(query: AttendeeSearchQuery): Record<string, unknown> | null {
  const filter: Record<string, unknown> = {};
  if (query.region) filter['location.region'] = query.region;
  if (query.city) filter['location.city'] = { $regex: escapeRegex(query.city), $options: 'i' };
  if (query.country) filter['location.country'] = { $regex: `^${escapeRegex(query.country)}$`, $options: 'i' };
  if (query.fiscalYear) filter['period.fiscalYear'] = query.fiscalYear;
  if (query.quarter) filter['period.quarter'] = query.quarter;
  if (query.eventName) filter.name = { $regex: escapeRegex(query.eventName), $options: 'i' };
  if (query.virtual != null) filter['location.virtual'] = query.virtual;
  return Object.keys(filter).length ? filter : null;
}

function normalizedEmail(email: string): string { return email.trim().toLowerCase(); }

function badgeDefinitionKey(event: IEvent, badgeName: string): string {
  const links = (event.sessions ?? []).flatMap(session => session.badges ?? [])
    .filter(badge => badge.name === badgeName)
    .map(badge => {
      try { return new URL(badge.link).pathname.match(/\/learn\/course\/([^/]+)/)?.[1] ?? badge.link.trim(); }
      catch { return badge.link.trim(); }
    })
    .filter(Boolean);
  return [...new Set(links)].sort().join('|') || `name:${badgeName.trim().toLowerCase()}`;
}

function matchesProfile(attendee: IAttendee, query: AttendeeSearchQuery): boolean {
  if (attendee.status === 'merged') return false;
  if (!(query.profileGroups ?? []).every(group => group.some(clause => {
    const pattern = new RegExp(clausePattern(clause), 'iu');
    const values = clause.field === 'emails' ? attendee.emails ?? [] : [attendee[clause.field] ?? ''];
    return values.some(value => pattern.test(value));
  }))) return false;
  if (query.company && !new RegExp(escapeRegex(query.company), 'i').test(attendee.company ?? '')) return false;
  if (!query.text) return true;
  const pattern = new RegExp(escapeRegex(query.text), 'i');
  return pattern.test(attendee.name ?? '') || (attendee.emails ?? []).some(email => pattern.test(email)) || pattern.test(attendee.company ?? '') || pattern.test(attendee.jobTitle ?? '');
}

async function projectCounts(attendees: WithId<IAttendee>[], events: IEvent[]) {
  const ids = new Set(attendees.map(attendee => attendee._id.toString()));
  const ownerByEmail = new Map<string, string>();
  for (const attendee of attendees) for (const email of attendee.emails ?? []) ownerByEmail.set(normalizedEmail(email), attendee._id.toString());
  const badgeSets = new Map<string, Set<string>>();
  const participationCounts = new Map<string, number>();
  const latestEvents = new Map<string, { id: string; name: string; date: string }>();
  for (const event of events) {
    // Directory events describe recorded roster associations, not an assertion
    // of confirmed attendance. Location filters retain their stricter provenance.
    {
      const seenInEvent = new Set<string>();
      for (const row of event.eventAttendees ?? []) {
        const id = row.attendeeId.toString();
        if (ids.has(id)) seenInEvent.add(id);
      }
      for (const id of seenInEvent) {
        participationCounts.set(id, (participationCounts.get(id) ?? 0) + 1);
        const current = latestEvents.get(id);
        const date = event.period?.date ?? '';
        const eventId = event._id!.toString();
        if (!current || date > current.date || date === current.date && eventId < current.id) latestEvents.set(id, { id: eventId, name: event.name, date });
      }
    }
    const assignments = new Map((event.badgeEarnerAssignments ?? []).map(assignment => [
      (assignment.emails ?? []).map(normalizedEmail).sort().join('|'), assignment.attendeeId,
    ]));
    for (const earner of event.badgedUsers ?? []) {
      const key = (earner.emails ?? []).map(normalizedEmail).sort().join('|');
      let targetIds: string[];
      if (assignments.has(key)) {
        const assignedId = assignments.get(key);
        targetIds = assignedId && ids.has(assignedId) ? [assignedId] : [];
      } else {
        targetIds = [...new Set((earner.emails ?? []).map(email => ownerByEmail.get(normalizedEmail(email))).filter((id): id is string => !!id))];
      }
      for (const id of targetIds) {
        const badges = badgeSets.get(id) ?? new Set<string>();
        for (const badge of earner.badges ?? []) badges.add(badgeDefinitionKey(event, badge));
        badgeSets.set(id, badges);
      }
    }
  }
  return { badgeSets, participationCounts, latestEvents };
}

function directoryRows(profiles: WithId<IAttendee>[], counts: Awaited<ReturnType<typeof projectCounts>>, offset: number, pageSize: number): AttendeeDirectoryRow[] {
  return profiles.map(a => ({ id: a._id.toString(), name: a.name, emails: a.emails ?? [], company: a.company ?? '', jobTitle: a.jobTitle ?? '',
    badgeCount: counts.badgeSets.get(a._id.toString())?.size ?? 0, participationCount: counts.participationCounts.get(a._id.toString()) ?? 0,
    latestEvent: counts.latestEvents.get(a._id.toString()) ?? null,
  })).sort((a, b) => (b.latestEvent?.date ?? '').localeCompare(a.latestEvent?.date ?? '') || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(offset, offset + pageSize);
}

export async function searchAttendeeDirectory(query: AttendeeSearchQuery, requestedPage: number): Promise<AttendeeDirectoryResult> {
  const db = await getDb();
  const page = Math.max(1, Math.min(MAX_PAGE, Math.floor(requestedPage) || 1));
  const pageSize = ATTENDEE_PAGE_SIZE;
  const offset = (page - 1) * pageSize;
  const attendeeCollection = db.collection<IAttendee>('attendees');
  const pattern = query.text ? { $regex: escapeRegex(query.text), $options: 'i' } : null;
  const attendeeFilter: Record<string, unknown> = { status: { $ne: 'merged' } };
  if (query.profileGroups?.length) attendeeFilter.$and = query.profileGroups.map(group => ({
    $or: group.map(clause => ({ [clause.field]: { $regex: clausePattern(clause), $options: 'i' } })),
  }));
  if (query.company) attendeeFilter.company = { $regex: escapeRegex(query.company), $options: 'i' };
  if (pattern) attendeeFilter.$or = [{ name: pattern }, { emails: pattern }, { company: pattern }, { jobTitle: pattern }];
  let scope = eventFilter(query);
  if (query.planName) {
    const plans = await db.collection<{ eventIds: ObjectId[] }>('enablementPlans').find({ name: { $regex: escapeRegex(query.planName), $options: 'i' } }).toArray();
    scope = { ...(scope ?? {}), _id: { $in: [...new Map(plans.flatMap(p => p.eventIds ?? []).map(id => [id.toHexString(), id])).values()] } };
  }
  if (canonicalAuthorityEnabled()) {
    const canonical = await readCanonicalScope(scope ?? {});
    requireCanonicalReady(canonical.projections);
    const resolve = canonicalResolver(canonical.attendees);
    const badgeSets = new Map<string, Set<string>>();
    const participationCounts = new Map<string, number>();
    const latestEvents = new Map<string, { id: string; name: string; date: string }>();
    const confirmed = new Set<string>();
    for (const projection of canonical.projections) {
      const event = canonical.events.find(e => String(e._id) === projection.eventId)!;
      projection.participantIds.forEach(id => confirmed.add(id));
      for (const row of projection.compatibility.eventAttendees) {
        const id = String(resolve(row.attendeeId));
        participationCounts.set(id, (participationCounts.get(id) ?? 0) + 1);
        const latest = latestEvents.get(id);
        const date = event.period?.date ?? '';
        if (!latest || date > latest.date || date === latest.date && projection.eventId < latest.id) latestEvents.set(id, { id: projection.eventId, name: event.name, date });
      }
      // Profile badge totals are global earned ownership, never event-only reassignment.
      for (const key of projection.achievementKeys) {
        const separator = key.indexOf('|');
        const id = key.slice(0, separator);
        if (id.startsWith('unresolved:')) continue;
        const badges = badgeSets.get(id) ?? new Set<string>();
        badges.add(key.slice(separator + 1)); badgeSets.set(id, badges);
      }
    }
    const candidates = canonical.attendees.filter(a => matchesProfile(a, query))
      .filter(a => !scope || (query.city || query.country || query.minBadgesExclusive === null && query.maxBadgesInclusive == null ? confirmed.has(String(a._id)) : confirmed.has(String(a._id)) || badgeSets.has(String(a._id))))
      .filter(a => query.minBadgesExclusive === null || (badgeSets.get(String(a._id))?.size ?? 0) > query.minBadgesExclusive)
      .filter(a => query.maxBadgesInclusive == null || (badgeSets.get(String(a._id))?.size ?? 0) <= query.maxBadgesInclusive) as WithId<IAttendee>[];
    return { rows: directoryRows(candidates, { badgeSets, participationCounts, latestEvents }, offset, pageSize), total: candidates.length, page, pageSize };
  }
  const hasBadgeFilter = query.minBadgesExclusive !== null || query.maxBadgesInclusive != null;
  const structured = !!scope || hasBadgeFilter;
  const eventsPromise = db.collection<IEvent>('events').find(scope ?? {}).project<IEvent>({
    name: 1, location: 1, period: 1, sessions: 1, eventAttendees: 1, attendeeListSource: 1, attendeeListImported: 1, zoomStats: 1,
    badgedUsers: 1, badgeEarnerAssignments: 1,
  }).toArray();

  if (!structured) {
    // Sort the complete candidate set before pagination, never just the current page.
    const [profiles, events] = await Promise.all([attendeeCollection.find(attendeeFilter).toArray(), eventsPromise]);
    const counts = await projectCounts(profiles, events);
    return { rows: directoryRows(profiles, counts, offset, pageSize), total: profiles.length, page, pageSize };
  }

  const events = await eventsPromise;
  const attendanceEvents = events.filter(event => event.attendeeListSource === 'imported' || event.attendeeListImported === true || !!event.zoomStats);
  if (scope && !hasBadgeFilter) {
    const ids = new Set(attendanceEvents.flatMap(event => (event.eventAttendees ?? []).map(row => row.attendeeId.toString())));
    const profiles = ids.size ? await attendeeCollection.find({ _id: { $in: [...ids].map(id => new ObjectId(id)) } }).toArray() : [];
    const candidates = profiles.filter(attendee => matchesProfile(attendee, query)).sort((a, b) => a.name.localeCompare(b.name) || a._id.toString().localeCompare(b._id.toString()));
    const counts = await projectCounts(profiles, events);
    return {
      rows: directoryRows(candidates, counts, offset, pageSize),
      total: candidates.length, page, pageSize,
    };
  }
  const rosterIds = new Set<string>();
  for (const event of attendanceEvents) for (const row of event.eventAttendees ?? []) rosterIds.add(row.attendeeId.toString());
  const allScopedEmails = [...new Set(events.flatMap(event => (event.badgedUsers ?? []).flatMap(user => user.emails ?? []).map(normalizedEmail).filter(Boolean)))];
  const selectors: Record<string, unknown>[] = [];
  if (rosterIds.size) selectors.push({ _id: { $in: [...rosterIds].map(id => new ObjectId(id)) } });
  if (allScopedEmails.length) selectors.push({ emails: { $in: allScopedEmails } });
  const profiles = await attendeeCollection.find({ ...attendeeFilter,
    ...(scope ? { $and: [...(attendeeFilter.$and as Record<string, unknown>[] ?? []), { $or: selectors.length ? selectors : [{ _id: { $in: [] } }] }] } : {}),
  }).toArray();
  const profileById = new Map(profiles.map(profile => [profile._id!.toString(), profile]));
  const counts = await projectCounts(profiles, events);
  const { badgeSets } = counts;
  const candidateIds = hasBadgeFilter ? new Set(profiles.map(p => p._id.toString())) : rosterIds;
  const matches = [...candidateIds]
    .map(id => profileById.get(id))
    .filter((attendee): attendee is WithId<IAttendee> => !!attendee && matchesProfile(attendee, query))
    .filter(attendee => !(query.city || query.country) || rosterIds.has(attendee._id.toString()))
    .filter(attendee => query.minBadgesExclusive === null || (badgeSets.get(attendee._id.toString())?.size ?? 0) > query.minBadgesExclusive)
    .filter(attendee => query.maxBadgesInclusive == null || (badgeSets.get(attendee._id.toString())?.size ?? 0) <= query.maxBadgesInclusive)
    .sort((a, b) => a.name.localeCompare(b.name) || a._id.toString().localeCompare(b._id.toString()));
  return {
    rows: directoryRows(matches, counts, offset, pageSize),
    total: matches.length, page, pageSize,
  };
}

export interface AttendeeHistoryRecord {
  eventId: string;
  eventName: string;
  date: string;
  fiscalYear: string;
  region: string;
  city: string;
  participation: 'confirmed' | 'badge-derived' | 'unknown' | 'not-on-roster';
  badgeUsage: boolean;
  badges: string[];
}

export async function getAttendeeProfile(id: string): Promise<{ attendee: WithId<IAttendee>; history: AttendeeHistoryRecord[] } | null> {
  if (!ObjectId.isValid(id)) return null;
  const db = await getDb();
  const requested = await db.collection<IAttendee>('attendees').findOne({ _id: new ObjectId(id) });
  if (!requested) return null;
  if (canonicalAuthorityEnabled()) {
    const canonical = await readCanonicalScope({});
    requireCanonicalReady(canonical.projections);
    if (!canonical.attendees.some(person => person._id!.equals(requested._id))) return null;
    const resolve = canonicalResolver(canonical.attendees);
    const canonicalId = resolve(requested._id);
    const attendee = canonical.attendees.find(person => person._id!.equals(canonicalId))!;
    const history: AttendeeHistoryRecord[] = [];
    for (const projection of canonical.projections) {
      const event = canonical.events.find(e => String(e._id) === projection.eventId)!;
      const checkpoint = canonical.checkpoints.find(c => String(c._id) === projection.eventId)!;
      const roster = projection.compatibility.eventAttendees.some(r => resolve(r.attendeeId).equals(canonicalId));
      const owned = checkpoint.earned.filter(o => !o.staff && o.ownerId && resolve(o.ownerId).equals(canonicalId));
      if (!roster && !owned.length) continue;
      const badges = [...new Map(owned.map(o => [o.definitionKey, o.badgeName])).values()];
      history.push({ eventId: projection.eventId, eventName: event.name, date: event.period?.date ?? '', fiscalYear: event.period?.fiscalYear ?? '',
        region: event.location?.region ?? '', city: event.location?.city ?? '', badgeUsage: owned.length > 0, badges,
        participation: projection.participantIds.includes(String(canonicalId)) ? 'confirmed' : roster ? event.attendeeListSource === 'badge-derived' ? 'badge-derived' : 'unknown' : 'not-on-roster' });
    }
    history.sort((a, b) => b.date.localeCompare(a.date) || a.eventId.localeCompare(b.eventId));
    return { attendee: attendee as WithId<IAttendee>, history };
  }
  const canonicalId = await resolveCanonicalAttendeeId(requested._id);
  const attendee = await db.collection<IAttendee>('attendees').findOne({ _id: canonicalId });
  if (!attendee) return null;
  const normalizedEmails = new Set((attendee.emails ?? []).map(normalizedEmail));
  const events = await db.collection<IEvent>('events').find({
    $or: [
      { 'eventAttendees.attendeeId': attendee._id },
      { 'badgedUsers.emails': { $in: [...normalizedEmails] } },
      { 'badgeEarnerAssignments.emails': { $in: [...normalizedEmails] } },
    ],
  }).project<IEvent>({
    name: 1, period: 1, location: 1, sessions: 1, eventAttendees: 1, attendeeListSource: 1, attendeeListImported: 1, zoomStats: 1,
    badgedUsers: 1, badgeEarnerAssignments: 1,
  }).sort({ 'period.date': -1, _id: 1 }).toArray();

  const history: AttendeeHistoryRecord[] = [];
  for (const event of events) {
    const roster = (event.eventAttendees ?? []).some(row => row.attendeeId.equals(attendee._id!));
    const confirmedSource = event.attendeeListSource === 'imported' || event.attendeeListImported === true || !!event.zoomStats;
    const badgeDerived = event.attendeeListSource === 'badge-derived' || (event.attendeeListImported === false && !event.zoomStats);
    const assignments = event.badgeEarnerAssignments ?? [];
    const earners = (event.badgedUsers ?? []).filter(user => {
      if (!(user.emails ?? []).some(email => normalizedEmails.has(normalizedEmail(email)))) return false;
      const key = (user.emails ?? []).map(normalizedEmail).sort().join('|');
      const assignment = assignments.find(item => item.emails.map(normalizedEmail).sort().join('|') === key);
      return !assignment || assignment.attendeeId === attendee._id!.toString();
    });
    const assignedHere = assignments.some(item => item.attendeeId === attendee._id!.toString());
    const assignedAway = assignments.some(item => item.attendeeId !== null && item.attendeeId !== attendee._id!.toString() && item.emails.some(email => normalizedEmails.has(normalizedEmail(email))));
    const badges = assignedAway ? [] : [...new Map(earners.flatMap(user => user.badges ?? []).map(name => [badgeDefinitionKey(event, name), name])).values()].sort();
    const participation = roster
      ? (confirmedSource ? 'confirmed' : badgeDerived ? 'badge-derived' : 'unknown')
      : 'not-on-roster';
    history.push({
      eventId: event._id!.toString(), eventName: event.name, date: event.period?.date ?? '', fiscalYear: event.period?.fiscalYear ?? '',
      region: event.location?.region ?? '', city: event.location?.city ?? '', participation, badgeUsage: assignedAway ? false : earners.length > 0 || assignedHere, badges,
    });
  }
  return { attendee: attendee as WithId<IAttendee>, history };
}
