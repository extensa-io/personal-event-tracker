// One-off: run the AI attendee-CSV mapping against a real file and print the
// resolved mapping + preview counts. Does NOT touch the database.
//
//   npx tsx src/scripts/tryAttendeeMapping.ts "assets/<file>.csv"

import { config } from 'dotenv';
import { readFileSync } from 'fs';
import Anthropic from '@anthropic-ai/sdk';
import {
  parseCsvRecords,
  cleanHeader,
  applyMapping,
  describeMapping,
  buildMappingPrompt,
  parseMappingResponse,
} from '../lib/attendee-mapping';
import { ANTHROPIC_MODEL } from '../lib/ai-model';

config({ path: '.env.local' });

async function main() {
  const path = process.argv[2] || 'assets/Manulife Waterloo Dev Day Tracker - June 2026 - Attendance.csv';
  const csvContent = readFileSync(path, 'utf-8');

  const records = parseCsvRecords(csvContent);
  const headers = records[0].map(cleanHeader);
  console.log(`\nParsed ${records.length - 1} data rows, ${headers.length} columns.\n`);
  console.log('Headers:');
  headers.forEach((h, i) => console.log(`  [${i}] ${h || '(blank)'}`));

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not set in .env.local');

  const { systemPrompt, userMessage } = buildMappingPrompt(headers, records.slice(1, 6));
  const client = new Anthropic({ apiKey });
  const message = await client.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 1024,
    system: systemPrompt,
    messages: [{ role: 'user', content: userMessage }],
  });

  const block = message.content.find(b => b.type === 'text');
  if (!block || block.type !== 'text') throw new Error('No text response from AI');

  const mapping = parseMappingResponse(block.text, headers.length);
  const result = applyMapping(records, mapping);

  console.log('\n── AI mapping ─────────────────────────────');
  console.log(JSON.stringify(mapping, null, 2));
  console.log('\n── Resolved (human) ───────────────────────');
  console.log(describeMapping(headers, mapping));
  console.log('\n── Preview counts ─────────────────────────');
  console.log(`  total data rows:        ${result.totalDataRows}`);
  console.log(`  to import (checked-in): ${result.importCount}`);
  console.log(`  skipped (no-show):      ${result.skippedNoShow}`);
  console.log('\n── First 5 attendees to import ────────────');
  result.attendees.slice(0, 5).forEach(a => console.log(`  ${a.name} <${a.email}> — ${a.jobTitle} @ ${a.company}`));
}

main().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
