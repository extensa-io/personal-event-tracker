import getClientPromise, { getDb } from '@/lib/db';

/**
 * Classify legacy event roster provenance using evidence that can be inferred
 * safely from persisted fields. Absence of import metadata cannot prove that an
 * old roster was badge-derived, so populated legacy rosters remain `unknown`.
 *
 * Usage: npx tsx src/scripts/backfillAttendeeListSource.ts [--apply]
 */
async function main() {
  const apply = process.argv.includes('--apply');
  try {
    const db = await getDb();
    const events = await db.collection('events').find({}).toArray();
    const summary = { scanned: events.length, imported: 0, badgeDerived: 0, noRoster: 0, unknown: 0, wouldUpdate: 0 };

    for (const event of events) {
      let source: 'imported' | 'badge-derived' | 'no-roster' | 'unknown';
      if (event.attendeeListSource === 'imported' || event.attendeeListSource === 'badge-derived' || event.attendeeListSource === 'no-roster' || event.attendeeListSource === 'unknown') {
        source = event.attendeeListSource;
      } else if (event.attendeeListImported === true || event.zoomStats) {
        source = 'imported';
      } else if (event.attendeeListImported === false) {
        source = 'badge-derived';
      } else if (!event.eventAttendees?.length) {
        source = 'no-roster';
      } else {
        // Legacy data can't distinguish manual/imported rosters from synthetic
        // badge-only rows. Preserve uncertainty rather than mislabeling as imported.
        source = 'unknown';
      }

      if (source === 'imported') summary.imported++;
      else if (source === 'badge-derived') summary.badgeDerived++;
      else if (source === 'no-roster') summary.noRoster++;
      else summary.unknown++;

      const flagMismatch = source === 'imported'
        ? event.attendeeListImported !== true
        : source === 'badge-derived' || source === 'no-roster'
          ? event.attendeeListImported !== false
          : event.attendeeListImported !== undefined;
      if (event.attendeeListSource !== source || flagMismatch) {
        summary.wouldUpdate++;
        if (apply) {
          await db.collection('events').updateOne(
            { _id: event._id },
            source === 'unknown'
              ? { $set: { attendeeListSource: source }, $unset: { attendeeListImported: '' } }
              : { $set: { attendeeListSource: source, attendeeListImported: source === 'imported' } }
          );
        }
      }
      console.log(`${apply ? 'CLASSIFIED' : 'WOULD CLASSIFY'}\t${event._id}\t${source}\t${event.name}`);
    }

    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...summary }, null, 2));
  } finally {
    const client = await getClientPromise();
    await client.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
