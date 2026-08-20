/**
 * Regenerate title, teaser, and content for an existing report using its
 * saved scope + presenter. Useful after tightening prompts or adding new
 * data to the prompt context.
 *
 * Usage: npx tsx src/scripts/resyncReportContent.ts <reportId> [--content-only]
 *
 * --content-only rewrites just the body and leaves the existing title and
 * teaser untouched, which is what you want for an already-published report
 * whose headline someone may have shared.
 */

import { config } from 'dotenv';

config({ path: '.env.local' });

if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

const args = process.argv.slice(2);
const contentOnly = args.includes('--content-only');
const reportId = args.find(a => !a.startsWith('--'));
if (!reportId) {
  console.error('Usage: npx tsx src/scripts/resyncReportContent.ts <reportId> [--content-only]');
  process.exit(1);
}

async function main() {
  const { ObjectId } = await import('mongodb');
  const { getDb } = await import('@/lib/db');
  const { buildPromptContext } = await import('@/lib/report-scope');
  const { generateTitle, generateTeaser, generateContent } = await import('@/lib/report-ai');

  const db = await getDb();
  const report = await db.collection('reports').findOne({ _id: new ObjectId(reportId) });
  if (!report) {
    console.error(`Report ${reportId} not found`);
    process.exit(1);
  }
  if (!report.scope) {
    console.error(`Report ${reportId} has no scope; nothing to regenerate from data.`);
    process.exit(1);
  }

  console.log(`Resyncing report: ${report.title}`);
  console.log(`  scope=${JSON.stringify(report.scope)} presenter=${report.presenter ?? '(none)'}`);

  const ctx = await buildPromptContext(report.scope, report.period, report.presenter);
  console.log(`  context: ${ctx.events.length} events, ${ctx.stats.sessionCount} sessions`);

  console.log(contentOnly
    ? '  generating content only (title and teaser preserved)...'
    : '  generating title, teaser, content in parallel...');

  const [title, teaser, content] = contentOnly
    ? [report.title as string, report.teaser as string, await generateContent(ctx)]
    : await Promise.all([generateTitle(ctx), generateTeaser(ctx), generateContent(ctx)]);

  const update = contentOnly
    ? { content, updatedAt: new Date() }
    : { title, teaser, content, updatedAt: new Date() };

  await db.collection('reports').updateOne(
    { _id: new ObjectId(reportId) },
    { $set: update }
  );

  if (contentOnly) {
    console.log(`\nDone. Title and teaser left as-is: ${title}`);
  } else {
    console.log('\nDone. New title:');
    console.log(`  ${title}`);
    console.log(`\nNew teaser:\n  ${teaser}\n`);
  }
  console.log(`New content (${content.length} chars) written to the report.`);

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
