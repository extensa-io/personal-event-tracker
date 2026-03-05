import { config } from 'dotenv';
import { MongoClient, Db } from 'mongodb';

config({ path: '.env.local' });

const uri = process.env.MONGODB_URI;
const skillsUri = process.env.MONGODB_SKILLS_URI;

if (!uri || !skillsUri) {
  console.error('MONGODB_URI and MONGODB_SKILLS_URI environment variables are required');
  process.exit(1);
}

interface Badge {
  name: string;
  link: string;
  totalEarned: number;
}

interface BadgedUser {
  name: string;
  email: string;
  badges: string[];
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
  const lowercaseWords = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
  const uppercaseWords: Record<string, string> = { mongodb: 'MongoDB', crud: 'CRUD', sql: 'SQL', api: 'API', nosql: 'NoSQL', rdbms: 'RDBMS' };
  return namepart
    .split('-')
    .map((w, i) => uppercaseWords[w] || (i > 0 && lowercaseWords.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

function buildPrefixFilter(slug: string) {
  const prefix = `/learn/course/${slug}/`;
  return {
    assessmentUrl: { $gte: prefix, $lt: prefix.slice(0, -1) + '0' },
    passed: true,
  };
}

async function fetchDeliveries(skillsDb: Db, slug: string) {
  const filter = buildPrefixFilter(slug);
  const projection = { firstName: 1, lastName: 1, email: 1, badge: 1 };

  // Only query deliveries (has {assessmentUrl, passed} index).
  // deliveries_fy26 has NO assessmentUrl index - records are duplicated in deliveries anyway.
  return skillsDb.collection('deliveries').find(filter, { projection }).toArray();
}

async function main() {
  const appClient = new MongoClient(uri!);
  const skillsClient = new MongoClient(skillsUri!);

  try {
    await Promise.all([appClient.connect(), skillsClient.connect()]);
    const appDb = appClient.db('personal_event_tracker');
    const skillsDb = skillsClient.db('skills_registry');

    const events = await appDb.collection('events').find({
      'sessions.badges': { $exists: true, $ne: [] }
    }).toArray();

    console.log(`Found ${events.length} events with badges\n`);

    let totalUpdated = 0;

    for (const event of events) {
      const badgeLinks: { name: string; link: string; sessionIdx: number; badgeIdx: number }[] = [];

      for (let si = 0; si < (event.sessions || []).length; si++) {
        const session = event.sessions[si];
        for (let bi = 0; bi < (session.badges || []).length; bi++) {
          const badge = session.badges[bi];
          if (badge.link) {
            badgeLinks.push({ name: badge.name, link: badge.link, sessionIdx: si, badgeIdx: bi });
          }
        }
      }

      if (badgeLinks.length === 0) continue;

      const userBadgeMap = new Map<string, { name: string; badges: Set<string> }>();
      const badgeResults: { link: string; oldCount: number; newCount: number; name: string }[] = [];
      let anyChanged = false;

      for (const bl of badgeLinks) {
        const slug = extractCourseSlug(bl.link);
        const deliveries = await fetchDeliveries(skillsDb, slug);
        const uniqueEmails = new Set<string>();

        for (const d of deliveries) {
          const email = (d.email as string).toLowerCase();
          uniqueEmails.add(email);

          const existing = userBadgeMap.get(email);
          if (existing) {
            existing.badges.add(d.badge as string);
          } else {
            userBadgeMap.set(email, {
              name: `${d.firstName} ${d.lastName}`.trim(),
              badges: new Set([d.badge as string]),
            });
          }
        }

        const oldCount = event.sessions[bl.sessionIdx].badges[bl.badgeIdx].totalEarned || 0;
        const newCount = uniqueEmails.size;
        const officialName = deliveries.length > 0 ? (deliveries[0].badge as string) : humanizeSlug(slug);
        const oldName = event.sessions[bl.sessionIdx].badges[bl.badgeIdx].name;

        badgeResults.push({ link: bl.link, oldCount, newCount, name: officialName });

        if (oldCount !== newCount) {
          anyChanged = true;
          event.sessions[bl.sessionIdx].badges[bl.badgeIdx].totalEarned = newCount;
        }
        if (oldName !== officialName) {
          anyChanged = true;
          event.sessions[bl.sessionIdx].badges[bl.badgeIdx].name = officialName;
        }
      }

      const badgedUsers: BadgedUser[] = Array.from(userBadgeMap.entries()).map(
        ([email, { name, badges }]) => ({ name, email, badges: Array.from(badges) })
      );

      const totalBadges = (event.sessions || []).reduce((sum: number, s: { badges?: Badge[] }) =>
        sum + (s.badges || []).reduce((bs: number, b: Badge) => bs + (b.totalEarned || 0), 0), 0
      );

      const oldBadged = event.report?.attendees?.badged || 0;
      const oldTotalBadges = event.report?.attendees?.badges || 0;

      if (anyChanged || oldBadged !== badgedUsers.length || oldTotalBadges !== totalBadges) {
        await appDb.collection('events').updateOne(
          { _id: event._id },
          {
            $set: {
              sessions: event.sessions,
              badgedUsers,
              'report.attendees.badged': badgedUsers.length,
              'report.attendees.badges': totalBadges,
            },
          }
        );
        totalUpdated++;

        console.log(`📋 ${event.name}`);
        for (const br of badgeResults) {
          const delta = br.newCount - br.oldCount;
          const deltaStr = delta > 0 ? `+${delta}` : delta === 0 ? '=' : `${delta}`;
          const marker = delta !== 0 ? ' *' : '';
          console.log(`   🏅 ${br.name}: ${br.oldCount} → ${br.newCount} (${deltaStr})${marker}`);
        }
        if (oldBadged !== badgedUsers.length) {
          console.log(`   👥 Badged attendees (unique): ${oldBadged} → ${badgedUsers.length}`);
        }
        if (oldTotalBadges !== totalBadges) {
          console.log(`   📊 Total badges: ${oldTotalBadges} → ${totalBadges}`);
        }
        console.log();
      } else {
        console.log(`⏭️  ${event.name} — no changes`);
      }
    }

    console.log(`\nDone. Updated ${totalUpdated} of ${events.length} events.`);
  } finally {
    await Promise.all([appClient.close(), skillsClient.close()]);
  }
}

main().catch(console.error);
