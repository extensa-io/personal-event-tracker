/** Re-run the actual Zoom preview/confirm route from a local CSV.
 * Usage: npx tsx src/scripts/reimportZoom.ts <eventId> <csvPath> [--apply]
 * Defaults to preview only. Apply saves a private pre-change snapshot in /tmp.
 */
import { config } from 'dotenv';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { NextRequest } from 'next/server';

config({ path: '.env.local' });

async function main() {
  const [id, csvPath] = process.argv.slice(2);
  if (!ObjectId.isValid(id ?? '') || !csvPath) throw new Error('Usage: reimportZoom.ts <eventId> <csvPath> [--apply]');
  const { getDb } = await import('@/lib/db');
  const { POST } = await import('@/app/api/events/[id]/import-attendees/route');
  const db = await getDb();
  const event = await db.collection('events').findOne({ _id: new ObjectId(id) });
  if (!event) throw new Error('Event not found');
  const apply = process.argv.includes('--apply');
  const csvContent = readFileSync(csvPath, 'utf8');
  const token = randomBytes(32).toString('hex');
  const key = await db.collection('apiKeys').insertOne({
    name: 'Temporary local Zoom reimport',
    keyHash: createHash('sha256').update(token).digest('hex'),
    isActive: true,
    createdAt: new Date(),
  });
  try {
    const invoke = (confirm: boolean) => POST(new NextRequest(`http://localhost/api/events/${id}/import-attendees`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ csvContent, confirm }),
    }), { params: Promise.resolve({ id }) });
    const preview = await invoke(false);
    const result = await preview.json();
    if (!preview.ok || result.kind !== 'zoom') throw new Error(JSON.stringify(result));
    console.log('Preview:', JSON.stringify(result.zoom, null, 2));
    if (!apply) return;
    const backup = join(mkdtempSync(join(tmpdir(), 'zoom-reimport-')), `${id}.json`);
    writeFileSync(backup, JSON.stringify(event, null, 2), { mode: 0o600 });
    console.log('Pre-change snapshot:', backup);
    const response = await invoke(true);
    if (!response.ok) throw new Error(JSON.stringify(await response.json()));
    const updated = await db.collection('events').findOne({ _id: new ObjectId(id) });
    const tiers: Record<string, number> = {};
    for (const a of updated?.eventAttendees ?? []) tiers[a.engagement] = (tiers[a.engagement] ?? 0) + 1;
    console.log('Saved:', JSON.stringify({ name: updated?.name, zoomStats: updated?.zoomStats, tiers, reportAttendees: updated?.report?.attendees }, null, 2));
    if (updated?.zoomStats?.windowSource !== 'participant-arrival-wave') throw new Error('Window source was not saved');
    if (!updated?.report?.attendees?.totalIsManual && updated?.report?.attendees?.total !== (tiers.premium ?? 0) + (tiers.meaningful ?? 0)) throw new Error('Attendee total did not reconcile');
  } finally {
    await db.collection('apiKeys').deleteOne({ _id: key.insertedId });
  }
}
main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
