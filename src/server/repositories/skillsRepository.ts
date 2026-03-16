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
  emails: string[];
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

function humanizeSlug(slug: string): string {
  const namepart = slug.replace(/-(on-demand|instructor-led)-.+$/, '');
  const lowercase = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
  const uppercase: Record<string, string> = { mongodb: 'MongoDB', crud: 'CRUD', sql: 'SQL', api: 'API', nosql: 'NoSQL', rdbms: 'RDBMS' };
  return namepart
    .split('-')
    .map((w, i) => uppercase[w] || (i > 0 && lowercase.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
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

  // Phase 1: build emailMap keyed by email
  const emailMap = new Map<string, { name: string; badges: Set<string> }>();
  const badgeInfos: { officialName: string; link: string; uniqueEmails: Set<string> }[] = [];

  for (const badge of badgeLinks) {
    const slug = extractCourseSlug(badge.link);
    const deliveries = await fetchDeliveriesBySlug(db, slug);

    const uniqueEmails = new Set<string>();
    for (const d of deliveries) {
      const email = d.email.toLowerCase();
      uniqueEmails.add(email);

      const existing = emailMap.get(email);
      if (existing) {
        existing.badges.add(d.badge);
      } else {
        const name = `${d.firstName} ${d.lastName}`.trim();
        emailMap.set(email, { name, badges: new Set([d.badge]) });
      }
    }

    const officialName = deliveries.length > 0 ? deliveries[0].badge : humanizeSlug(slug);
    badgeInfos.push({ officialName, link: badge.link, uniqueEmails });
  }

  // Phase 2: deduplicate by name — merge entries with the same name into one record
  const nameMap = new Map<string, { name: string; emails: string[]; badges: Set<string> }>();
  for (const [email, { name, badges }] of emailMap) {
    const key = name.toLowerCase().trim().replace(/\s+/g, ' ');
    const existing = nameMap.get(key);
    if (existing) {
      existing.emails.push(email);
      for (const b of badges) existing.badges.add(b);
    } else {
      nameMap.set(key, { name, emails: [email], badges: new Set(badges) });
    }
  }

  // Phase 3: convert nameMap to BadgedUser[]
  const badgedUsers: BadgedUser[] = Array.from(nameMap.values()).map(({ name, emails, badges }) => ({
    name,
    emails,
    badges: Array.from(badges),
  }));

  // Compute totalEarned per badge as count of deduplicated people who earned it
  const badges: { name: string; link: string; totalEarned: number }[] = badgeInfos.map(({ officialName, link }) => ({
    name: officialName,
    link,
    totalEarned: badgedUsers.filter(u => u.badges.includes(officialName)).length,
  }));

  return { badges, badgedUsers };
}
