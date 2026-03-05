import { Db } from 'mongodb';
import { getSkillsDb } from '@/lib/skillsDb';

interface SkillDelivery {
  firstName: string;
  lastName: string;
  email: string;
  passed: boolean;
  assessmentUrl: string;
  badge: string;
}

export interface BadgedUser {
  name: string;
  email: string;
  badges: string[];
}

export interface BadgeStats {
  totalEarned: number;
  badgedUsers: BadgedUser[];
}

function extractCourseSlug(badgeLink: string): string {
  let path: string;
  try {
    path = new URL(badgeLink.trim()).pathname;
  } catch {
    path = badgeLink.trim();
  }
  const match = path.match(/\/learn\/course\/([^/]+)/);
  return match ? match[1] : path;
}

function buildPrefixFilter(slug: string) {
  // Index range scan: uses {assessmentUrl, passed} compound index on deliveries.
  // Prefix "/learn/course/{slug}/" is bounded by $gte and $lt with next ascii char after "/".
  const prefix = `/learn/course/${slug}/`;
  return {
    assessmentUrl: { $gte: prefix, $lt: prefix.slice(0, -1) + '0' },
    passed: true,
  };
}

async function fetchDeliveriesBySlug(db: Db, slug: string): Promise<SkillDelivery[]> {
  const projection = { firstName: 1, lastName: 1, email: 1, passed: 1, assessmentUrl: 1, badge: 1 };
  const filter = buildPrefixFilter(slug);

  // Only query deliveries collection which has {assessmentUrl, passed} compound index.
  // deliveries_fy26 has NO assessmentUrl index so querying it would cause a full collection scan.
  // Records are duplicated across both collections so deliveries alone is sufficient.
  const results = await db.collection('deliveries').find(filter, { projection }).toArray();

  return results as unknown as SkillDelivery[];
}

export async function getBadgeStatsByUrls(
  badgeLinks: { name: string; link: string }[]
): Promise<{ badges: { name: string; link: string; totalEarned: number }[]; badgedUsers: BadgedUser[] }> {
  if (badgeLinks.length === 0) {
    return { badges: [], badgedUsers: [] };
  }

  const db = await getSkillsDb();
  const userBadgeMap = new Map<string, { name: string; badges: Set<string> }>();
  const badges: { name: string; link: string; totalEarned: number }[] = [];

  for (const badge of badgeLinks) {
    const slug = extractCourseSlug(badge.link);
    const deliveries = await fetchDeliveriesBySlug(db, slug);

    const uniqueEmails = new Set<string>();
    for (const d of deliveries) {
      const email = d.email.toLowerCase();
      uniqueEmails.add(email);

      const existing = userBadgeMap.get(email);
      if (existing) {
        existing.badges.add(d.badge);
      } else {
        const name = `${d.firstName} ${d.lastName}`.trim();
        userBadgeMap.set(email, { name, badges: new Set([d.badge]) });
      }
    }

    // Use the official badge name from the skills DB if available
    const officialName = deliveries.length > 0 ? deliveries[0].badge : badge.name;

    badges.push({
      name: officialName,
      link: badge.link,
      totalEarned: uniqueEmails.size,
    });
  }

  const badgedUsers: BadgedUser[] = Array.from(userBadgeMap.entries()).map(
    ([email, { name, badges }]) => ({
      name,
      email,
      badges: Array.from(badges),
    })
  );

  return { badges, badgedUsers };
}
