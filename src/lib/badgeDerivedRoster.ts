import { ObjectId } from 'mongodb';
import { IEventAttendee, IBadgeEarnerAssignment } from '@/server/models/event';
import { isMongoDBEmail, upsertAttendee } from '@/server/repositories/attendeeRepository';

/** Rebuild the badge-derived list on every refresh, not just its first sync.
 * Explicit human assignments win; off-roster decisions are never undone.
 * No name-based fuzzy merging is performed while building this list.
 */
export async function rebuildBadgeDerivedRoster(
  users: { name: string; emails: string[]; badges: string[] }[],
  assignments: IBadgeEarnerAssignment[] = [],
): Promise<IEventAttendee[]> {
  const key = (emails: string[]) => emails.map(email => email.toLowerCase().trim()).sort().join('|');
  const byIdentity = new Map(assignments.map(assignment => [key(assignment.emails), assignment.attendeeId]));
  const rows = new Map<string, IEventAttendee>();
  for (const user of users) {
    if (!user.badges.length) continue;
    const identity = key(user.emails);
    let attendeeId: ObjectId;
    if (byIdentity.has(identity)) {
      const assignedId = byIdentity.get(identity);
      if (!assignedId) continue;
      attendeeId = new ObjectId(assignedId);
    } else {
      const email = user.emails.find(email => !isMongoDBEmail(email));
      if (!email) continue;
      attendeeId = await upsertAttendee({ name: user.name, email, company: '', jobTitle: '' });
    }
    rows.set(attendeeId.toString(), { attendeeId, engagement: 'premium' });
  }
  return [...rows.values()];
}
