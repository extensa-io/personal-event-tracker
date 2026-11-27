import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { escapeRegex, AttendeeSearchQuery } from '@/lib/attendeeSearch';
import { IAttendee } from '@/server/models/attendee';
import { IEvent } from '@/server/models/event';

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
  if (query.fiscalYear) filter['period.fiscalYear'] = query.fiscalYear;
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
  if (query.company && !new RegExp(escapeRegex(query.company), 'i').test(attendee.company ?? '')) return false;
  if (!query.text) return true;
  const pattern = new RegExp(escapeRegex(query.text), 'i');
  return pattern.test(attendee.name ?? '') || (attendee.emails ?? []).some(email => pattern.test(email)) || pattern.test(attendee.company ?? '');
}

async function projectCounts(attendees: WithId<IAttendee>[], events: IEvent[]) {
  const ids = new Set(attendees.map(attendee => attendee._id.toString()));
  const ownerByEmail = new Map<string, string>();
  for (const attendee of attendees) for (const email of attendee.emails ?? []) ownerByEmail.set(normalizedEmail(email), attendee._id.toString());
  const badgeSets = new Map<string, Set<string>>();
  const participationCounts = new Map<string, number>();
  for (const event of events) {
    const confirmedSource = event.attendeeListSource === 'imported' || event.attendeeListImported === true || !!event.zoomStats;
    if (confirmedSource) {
      const seenInEvent = new Set<string>();
      for (const row of event.eventAttendees ?? []) {
        const id = row.attendeeId.toString();
        if (ids.has(id)) seenInEvent.add(id);
      }
      for (const id of seenInEvent) participationCounts.set(id, (participationCounts.get(id) ?? 0) + 1);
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
  return { badgeSets, participationCounts };
}

export async function searchAttendeeDirectory(query: AttendeeSearchQuery, requestedPage: number): Promise<AttendeeDirectoryResult> {
  const db = await getDb();
  const page = Math.max(1, Math.min(MAX_PAGE, Math.floor(requestedPage) || 1));
  const pageSize = ATTENDEE_PAGE_SIZE;
  const offset = (page - 1) * pageSize;
  const attendeeCollection = db.collection<IAttendee>('attendees');
  const pattern = query.text ? { $regex: escapeRegex(query.text), $options: 'i' } : null;
  const attendeeFilter: Record<string, unknown> = {};
  if (query.company) attendeeFilter.company = { $regex: escapeRegex(query.company), $options: 'i' };
  if (pattern) attendeeFilter.$or = [{ name: pattern }, { emails: pattern }, { company: pattern }];
  const scope = eventFilter(query);
  const structured = !!scope || query.minBadgesExclusive !== null;
  const eventsPromise = db.collection<IEvent>('events').find(scope ?? {}).project<IEvent>({
    name: 1, location: 1, period: 1, sessions: 1, eventAttendees: 1, attendeeListSource: 1, attendeeListImported: 1, zoomStats: 1,
    badgedUsers: 1, badgeEarnerAssignments: 1,
  }).toArray();

  if (!structured) {
    const [total, pageProfiles, events] = await Promise.all([
      attendeeCollection.countDocuments(attendeeFilter),
      attendeeCollection.find(attendeeFilter).sort({ name: 1, _id: 1 }).skip(offset).limit(pageSize).toArray(),
      eventsPromise,
    ]);
    const { badgeSets, participationCounts } = await projectCounts(pageProfiles, events);
    return {
      rows: pageProfiles.map(a => ({ id: a._id!.toString(), name: a.name, emails: a.emails ?? [], company: a.company ?? '', jobTitle: a.jobTitle ?? '', badgeCount: badgeSets.get(a._id!.toString())?.size ?? 0, participationCount: participationCounts.get(a._id!.toString()) ?? 0 })),
      total, page, pageSize,
    };
  }

  const events = await eventsPromise;
  const attendanceEvents = events.filter(event => event.attendeeListSource === 'imported' || event.attendeeListImported === true || !!event.zoomStats);
  if (scope && query.minBadgesExclusive === null) {
    const ids = new Set(attendanceEvents.flatMap(event => (event.eventAttendees ?? []).map(row => row.attendeeId.toString())));
    const profiles = ids.size ? await attendeeCollection.find({ _id: { $in: [...ids].map(id => new ObjectId(id)) } }).toArray() : [];
    const candidates = profiles.filter(attendee => matchesProfile(attendee, query)).sort((a, b) => a.name.localeCompare(b.name) || a._id.toString().localeCompare(b._id.toString()));
    const { badgeSets, participationCounts } = await projectCounts(profiles, events);
    return {
      rows: candidates.slice(offset, offset + pageSize).map(a => ({ id: a._id.toString(), name: a.name, emails: a.emails ?? [], company: a.company ?? '', jobTitle: a.jobTitle ?? '', badgeCount: badgeSets.get(a._id.toString())?.size ?? 0, participationCount: participationCounts.get(a._id.toString()) ?? 0 })),
      total: candidates.length, page, pageSize,
    };
  }
  const rosterIds = new Set<string>();
  for (const event of attendanceEvents) for (const row of event.eventAttendees ?? []) rosterIds.add(row.attendeeId.toString());
  const allScopedEmails = [...new Set(events.flatMap(event => (event.badgedUsers ?? []).flatMap(user => user.emails ?? []).map(normalizedEmail).filter(Boolean)))];
  const selectors: Record<string, unknown>[] = [];
  if (rosterIds.size) selectors.push({ _id: { $in: [...rosterIds].map(id => new ObjectId(id)) } });
  if (allScopedEmails.length) selectors.push({ emails: { $in: allScopedEmails } });
  const profiles = selectors.length ? await attendeeCollection.find({ $or: selectors }).toArray() : [];
  const profileById = new Map(profiles.map(profile => [profile._id!.toString(), profile]));
  const { badgeSets, participationCounts } = await projectCounts(profiles, events);
  const candidateIds = query.minBadgesExclusive !== null ? new Set([...rosterIds, ...badgeSets.keys()]) : rosterIds;
  const matches = [...candidateIds]
    .map(id => profileById.get(id))
    .filter((attendee): attendee is WithId<IAttendee> => !!attendee && matchesProfile(attendee, query))
    .filter(attendee => query.minBadgesExclusive === null || (badgeSets.get(attendee._id.toString())?.size ?? 0) > query.minBadgesExclusive)
    .sort((a, b) => a.name.localeCompare(b.name) || a._id.toString().localeCompare(b._id.toString()));
  return {
    rows: matches.slice(offset, offset + pageSize).map(a => ({ id: a._id.toString(), name: a.name, emails: a.emails ?? [], company: a.company ?? '', jobTitle: a.jobTitle ?? '', badgeCount: badgeSets.get(a._id.toString())?.size ?? 0, participationCount: participationCounts.get(a._id.toString()) ?? 0 })),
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
  const attendee = await db.collection<IAttendee>('attendees').findOne({ _id: new ObjectId(id) });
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
