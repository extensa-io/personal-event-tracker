/**
 * Regenerate title, teaser, and content for an existing report using its
 * saved scope + presenter. Useful after tightening prompts or adding new
 * data to the prompt context.
 *
 * Usage: npx tsx src/scripts/resyncReportContent.ts <reportId>
 */

import { config } from 'dotenv';

config({ path: '.env.local' });

if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI environment variable is not defined');
  process.exit(1);
}

const reportId = process.argv[2];
if (!reportId) {
  console.error('Usage: npx tsx src/scripts/resyncReportContent.ts <reportId>');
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

  console.log('  generating title, teaser, content in parallel...');
  const [title, teaser, content] = await Promise.all([
    generateTitle(ctx),
    generateTeaser(ctx),
    generateContent(ctx),
  ]);

  await db.collection('reports').updateOne(
    { _id: new ObjectId(reportId) },
    { $set: { title, teaser, content, updatedAt: new Date() } }
  );

  console.log('\nDone. New title:');
  console.log(`  ${title}`);
  console.log(`\nNew teaser:\n  ${teaser}\n`);
  console.log(`New content (${content.length} chars) written to the report.`);

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
