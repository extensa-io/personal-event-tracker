import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import Anthropic from '@anthropic-ai/sdk';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findEventById, updateEvent } from '@/server/repositories/eventRepository';
import { upsertAttendees, recalculateEngagementFromBadges, isMongoDBEmail, countAttendeesWithBadges } from '@/server/repositories/attendeeRepository';
import { resolveAttendeeTotal } from '@/lib/attendeeTotals';
import { recalculatePlansForEvent } from '@/lib/plans';
import {
  parseCsvRecords,
  cleanHeader,
  applyMapping,
  describeMapping,
  buildMappingPrompt,
  summarizeColumns,
  parseMappingResponse,
  ColumnMapping,
} from '@/lib/attendee-mapping';
import { ANTHROPIC_MODEL } from '@/lib/ai-model';

const MAPPING_MODEL = ANTHROPIC_MODEL;

type RouteParams = { params: Promise<{ id: string }> };

const ENGAGEMENT_ORDER: Record<string, number> = { premium: 0, meaningful: 1, low: 2, registered: 3 };

type EngagementTier = 'premium' | 'meaningful' | 'low' | 'registered';

function deduplicateByAttendeeId(
  list: { attendeeId: ObjectId; engagement: EngagementTier }[]
): { attendeeId: ObjectId; engagement: EngagementTier }[] {
  const seen = new Map<string, { attendeeId: ObjectId; engagement: string }>();
  for (const a of list) {
    const key = a.attendeeId.toString();
    const existing = seen.get(key);
    if (!existing || (ENGAGEMENT_ORDER[a.engagement] ?? 99) < (ENGAGEMENT_ORDER[existing.engagement] ?? 99)) {
      seen.set(key, a);
    }
  }
  return [...seen.values()] as { attendeeId: ObjectId; engagement: EngagementTier }[];
}

// ─── CSV helpers ──────────────────────────────────────────────────────────────

function parseRow(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

// ─── Zoom QoS CSV detection & parsing ────────────────────────────────────────

function isZoomQosCsv(sample: string[]): boolean {
  return sample.length > 0 && parseRow(sample[0])[0]?.trim() === 'Meeting ID';
}

// New Zoom participants report (no QoS / no Meeting ID preamble): the very
// first row is the column header. Detect by required columns rather than name
// (case-insensitive) so the import survives small label changes.
function isZoomParticipantsCsv(sample: string[]): boolean {
  if (sample.length === 0) return false;
  const headers = parseRow(sample[0]).map(h => h.toLowerCase());
  const hasEmail = headers.includes('email');
  const hasJoin = headers.some(h => h === 'join time' || h === 'join_time');
  const hasLeave = headers.some(h => h === 'leave time' || h === 'leave_time');
  const hasName = headers.some(h => h.startsWith('name') || h === 'participant' || h === 'full name');
  return hasEmail && hasJoin && hasLeave && hasName;
}

// Pull "HH:MM[:SS] AM/PM" out of a string. The newer Zoom export prefixes the
// time with a date ("2026-05-25 05:53:18 PM"); the older QoS format had just
// the time. An unanchored search handles both.
function extractTimeString(raw: string): string {
  const match = raw.match(/(\d{1,2}:\d{2}(?::\d{2})?\s*[AaPp][Mm])/);
  return match ? match[1].trim() : raw.trim();
}

interface ZoomParticipant { name: string; email: string; joinTime: string; leaveTime: string; }

function parseZoomCsv(lines: string[]): { topic: string; meetingStart: string; participants: ZoomParticipant[] } {
  const metaValues = parseRow(lines[1]);
  const topic = metaValues[1] || 'Webinar';
  const meetingStart = metaValues[10] || '';

  // Find the participant data section header
  const headerIdx = lines.findIndex(l => parseRow(l)[0]?.trim() === 'Participant');
  if (headerIdx === -1) return { topic, meetingStart, participants: [] };

  const headers = parseRow(lines[headerIdx]);
  console.log(`[import-attendees] Zoom participant headers (${headers.length} cols): ${headers.slice(0, 6).join(', ')}...`);

  // Only extract the 4 columns we need — discard all QoS telemetry
  const nameCol = 0;
  const emailCol = 1;
  const joinCol = headers.indexOf('Join Time');
  const leaveCol = headers.indexOf('Leave Time');
  console.log(`[import-attendees] Using cols — name:${nameCol}, email:${emailCol}, join:${joinCol}, leave:${leaveCol}`);

  const participants: ZoomParticipant[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const row = parseRow(lines[i]);
    if (!row[nameCol]?.trim()) continue;
    participants.push({
      name: row[nameCol].trim().replace(/\s*\(Guest\)\s*$/i, ''),
      email: row[emailCol]?.trim() || '',
      joinTime: extractTimeString(row[joinCol] || ''),
      leaveTime: extractTimeString(row[leaveCol] || ''),
    });
  }

  return { topic, meetingStart, participants };
}

function parseZoomParticipantsCsv(lines: string[]): { participants: ZoomParticipant[] } {
  const headers = parseRow(lines[0]);
  const lowered = headers.map(h => h.toLowerCase());

  const findCol = (...candidates: string[]): number => {
    for (const c of candidates) {
      const idx = lowered.indexOf(c.toLowerCase());
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const findColStartsWith = (prefix: string): number => {
    const p = prefix.toLowerCase();
    return lowered.findIndex(h => h.startsWith(p));
  };

  const nameCol = findCol('Participant', 'Full Name') !== -1
    ? findCol('Participant', 'Full Name')
    : findColStartsWith('name');
  const emailCol = findCol('Email');
  const joinCol = findCol('Join time', 'Join Time', 'Join_Time');
  const leaveCol = findCol('Leave time', 'Leave Time', 'Leave_Time');

  console.log(`[import-attendees] Zoom participants headers (${headers.length} cols): ${headers.join(', ')}`);
  console.log(`[import-attendees] Using cols — name:${nameCol}, email:${emailCol}, join:${joinCol}, leave:${leaveCol}`);

  const participants: ZoomParticipant[] = [];
  for (let i = 1; i < lines.length; i++) {
    const row = parseRow(lines[i]);
    if (!row[nameCol]?.trim()) continue;
    participants.push({
      name: row[nameCol].trim().replace(/\s*\(Guest\)\s*$/i, ''),
      email: row[emailCol]?.trim() || '',
      joinTime: extractTimeString(row[joinCol] || ''),
      leaveTime: extractTimeString(row[leaveCol] || ''),
    });
  }

  return { participants };
}

// ─── Deterministic Zoom engagement analysis ───────────────────────────────────

function parseTimeToMinutes(timeStr: string): number {
  const match = timeStr.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])/);
  if (!match) return 0;
  let h = parseInt(match[1]);
  const m = parseInt(match[2]);
  const ampm = match[3].toUpperCase();
  if (ampm === 'PM' && h !== 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  return h * 60 + m;
}

function minutesToTimeStr(total: number): string {
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${m.toString().padStart(2, '0')} ${ampm}`;
}

function inferWindowStart(participants: ZoomParticipant[]): number {
  const joinRate = new Map<number, number>();
  for (const p of participants) {
    const join = parseTimeToMinutes(p.joinTime);
    joinRate.set(join, (joinRate.get(join) || 0) + 1);
  }
  let peakMinute = 0, peakCount = 0;
  for (const [t, count] of joinRate) {
    if (count > peakCount) { peakCount = count; peakMinute = t; }
  }
  console.log(`[import-attendees] Inferred window start from peak join: ${minutesToTimeStr(peakMinute)} (count: ${peakCount})`);
  return peakMinute;
}

function parseTime24ToMinutes(timeStr: string): number {
  const match = timeStr.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return -1;
  return parseInt(match[1]) * 60 + parseInt(match[2]);
}

function computeZoomAnalysis(
  participants: ZoomParticipant[],
  durationMinutes: number,
  explicitStartTime?: string, // HH:MM 24h — if provided, skip peak-join inference
): {
  effectiveWindow: { start: string; end: string };
  totalParticipants: number;
  meaningfulEngagement: number;
  premiumEngagement: number;
  attendanceRate: number;
  attendees: { name: string; email: string; engagementPct: number; tier: EngagementTier }[];
} {
  let windowStart: number;

  if (explicitStartTime) {
    // Use the event's configured start time directly
    const explicit = parseTime24ToMinutes(explicitStartTime);
    if (explicit >= 0) {
      windowStart = explicit;
      console.log(`[import-attendees] Using explicit start time: ${explicitStartTime} (${windowStart} min)`);
    } else {
      console.warn(`[import-attendees] Could not parse startTime "${explicitStartTime}", falling back to peak-join inference`);
      windowStart = inferWindowStart(participants);
    }
  } else {
    windowStart = inferWindowStart(participants);
  }

  const windowEnd = windowStart + durationMinutes;
  console.log(`[import-attendees] Effective window: ${minutesToTimeStr(windowStart)}–${minutesToTimeStr(windowEnd)}`);

  const attendees: { name: string; email: string; engagementPct: number; tier: EngagementTier }[] = [];
  let meaningfulEngagement = 0;
  let premiumEngagement = 0;

  for (const p of participants) {
    const join = parseTimeToMinutes(p.joinTime);
    const leave = parseTimeToMinutes(p.leaveTime);
    const overlapStart = Math.max(join, windowStart);
    const overlapEnd = Math.min(leave, windowEnd);
    const overlapMinutes = Math.max(0, overlapEnd - overlapStart);
    const engagementPct = Math.round((overlapMinutes / durationMinutes) * 1000) / 10;
    const stayedToEnd = leave >= windowEnd;

    let tier: EngagementTier;
    if (engagementPct >= 66 || (engagementPct >= 50 && stayedToEnd)) {
      tier = 'premium';
      premiumEngagement++;
      meaningfulEngagement++;
    } else if (engagementPct >= 50) {
      tier = 'meaningful';
      meaningfulEngagement++;
    } else {
      tier = 'low';
    }

    attendees.push({ name: p.name, email: p.email, engagementPct, tier });
  }

  const attendanceRate = Math.round((premiumEngagement / participants.length) * 1000) / 10;

  return {
    effectiveWindow: { start: minutesToTimeStr(windowStart), end: minutesToTimeStr(windowEnd) },
    totalParticipants: participants.length,
    meaningfulEngagement,
    premiumEngagement,
    attendanceRate,
    attendees,
  };
}

// ─── Route handler ────────────────────────────────────────────────────────────

// The guest-list analyse phase calls Claude; give the function room beyond the
// 10s Vercel default so a slow model response returns JSON instead of a 504.
export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
   try {
    const { id } = await params;
    console.log(`[import-attendees] START event=${id}`);

    const event = await findEventById(id);
    if (!event) {
      console.log(`[import-attendees] Event not found: ${id}`);
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const body = await request.json();
    const { csvContent, mapping: confirmedMapping, confirm } = body as {
      csvContent?: string;
      mapping?: ColumnMapping;
      confirm?: boolean;
    };

    if (!csvContent || typeof csvContent !== 'string') {
      return NextResponse.json({ error: 'csvContent is required' }, { status: 400 });
    }

    const lines = csvContent.split(/\r?\n/).filter(l => l.trim());
    console.log(`[import-attendees] Total lines: ${lines.length}`);

    // Sample first few lines to study structure and detect format
    const sample = lines.slice(0, 5);
    console.log(`[import-attendees] Sample lines:`);
    sample.forEach((l, i) => console.log(`  [${i}] ${l.slice(0, 120)}`));

    // ── Zoom branch (QoS report OR simple participants report) ───────────────
    const isQos = isZoomQosCsv(sample);
    const isParticipants = !isQos && isZoomParticipantsCsv(sample);
    if (isQos || isParticipants) {
      let participants: ZoomParticipant[];
      if (isQos) {
        console.log(`[import-attendees] Detected: Zoom QoS CSV`);
        const parsed = parseZoomCsv(lines);
        console.log(`[import-attendees] Parsed: topic="${parsed.topic}", meetingStart="${parsed.meetingStart}", participants=${parsed.participants.length}`);
        participants = parsed.participants;
      } else {
        console.log(`[import-attendees] Detected: Zoom participants CSV`);
        participants = parseZoomParticipantsCsv(lines).participants;
        console.log(`[import-attendees] Parsed: participants=${participants.length}`);
      }

      const durationMinutes = ((event.duration?.hours ?? 1) * 60) + (event.duration?.minutes ?? 0) || 60;
      console.log(`[import-attendees] Session duration: ${durationMinutes} min`);

      const analysis = computeZoomAnalysis(participants, durationMinutes, event.startTime);
      console.log(`[import-attendees] Analysis: total=${analysis.totalParticipants}, premium=${analysis.premiumEngagement}, meaningful=${analysis.meaningfulEngagement}, rate=${analysis.attendanceRate}%`);

      const filteredAttendees = analysis.attendees.filter(a => !isMongoDBEmail(a.email));
      console.log(`[import-attendees] After MongoDB filter: ${filteredAttendees.length} / ${analysis.attendees.length}`);

      // ── Phase 1: return a preview of the computed engagement (no DB write) ──
      if (!confirm) {
        const tierCount = (t: EngagementTier) => filteredAttendees.filter(a => a.tier === t).length;
        return NextResponse.json({
          applied: false,
          phase: 'preview',
          kind: 'zoom',
          zoom: {
            format: isQos ? 'Zoom QoS report' : 'Zoom participants report',
            effectiveWindow: analysis.effectiveWindow,
            totalParticipants: analysis.totalParticipants,
            attendanceRate: analysis.attendanceRate,
            premium: tierCount('premium'),
            meaningful: tierCount('meaningful'),
            low: tierCount('low'),
          },
        });
      }

      // ── Phase 2: write ────────────────────────────────────────────────────
      const attendeeIds = await upsertAttendees(
        filteredAttendees.map(a => ({ name: a.name, email: a.email, company: '', jobTitle: '' }))
      );
      console.log(`[import-attendees] Upserted ${attendeeIds.length} attendee records`);

      const eaMap = new Map<string, { attendeeId: ObjectId; engagement: EngagementTier }>();
      for (let i = 0; i < attendeeIds.length; i++) {
        const key = attendeeIds[i].toString();
        const tier = filteredAttendees[i].tier;
        const existing = eaMap.get(key);
        if (!existing || (ENGAGEMENT_ORDER[tier] ?? 99) < (ENGAGEMENT_ORDER[existing.engagement] ?? 99)) {
          eaMap.set(key, { attendeeId: attendeeIds[i], engagement: tier });
        }
      }
      const eventAttendees = [...eaMap.values()];

      const zoomStats = {
        effectiveWindow: analysis.effectiveWindow,
        totalParticipants: analysis.totalParticipants,
        meaningfulEngagement: analysis.meaningfulEngagement,
        premiumEngagement: analysis.premiumEngagement,
        attendanceRate: analysis.attendanceRate,
        importedAt: new Date().toISOString(),
      };

      // `total` is the engaged subset (premium + meaningful), not every Zoom
      // join — see resolveAttendeeTotal. A later badge sync recomputes it with
      // the same rule once badge earners have been promoted to premium.
      const total = resolveAttendeeTotal({
        virtual: !!event.location?.virtual,
        hasZoomStats: true,
        eventAttendees,
        badgedAttendees: event.report?.attendees?.badgedAttendees ?? 0,
        currentTotal: event.report?.attendees?.total,
        totalIsManual: event.report?.attendees?.totalIsManual,
      });

      console.log(`[import-attendees] Saving event (${eventAttendees.length} attendees, total=${total})...`);
      await updateEvent(id, {
        eventAttendees,
        zoomStats,
        report: {
          ...event.report,
          attendees: { ...event.report?.attendees, total },
        },
      } as never);

      console.log(`[import-attendees] Recalculating plans...`);
      await recalculatePlansForEvent(id);

      const premium = eventAttendees.filter(a => a.engagement === 'premium').length;
      const meaningful = eventAttendees.filter(a => a.engagement === 'meaningful').length;
      const low = eventAttendees.filter(a => a.engagement === 'low').length;
      console.log(`[import-attendees] DONE — premium=${premium}, meaningful=${meaningful}, low=${low}`);

      return NextResponse.json({ applied: true, premium, meaningful, low, registered: 0, total: analysis.totalParticipants, zoomStats });
    }

    // ── Guest list / registration CSV branch (AI-mapped) ──────────────────────
    // The format is never consistent, so instead of hard-coding header names we
    // have Claude analyse the header + sample rows and return a column mapping.
    // Phase 1 (no mapping in body): analyse and return a preview to confirm.
    // Phase 2 (mapping in body):    apply the confirmed mapping and write.
    console.log(`[import-attendees] Detected: guest list / registration CSV`);

    const records = parseCsvRecords(csvContent);
    if (records.length < 2) {
      return NextResponse.json({ error: 'No data rows found in CSV' }, { status: 400 });
    }
    const headers = records[0].map(cleanHeader);
    console.log(`[import-attendees] Headers (${headers.length}): ${headers.join(' | ')}`);

    // ── Phase 1: analyse headers and return a preview (no DB write) ───────────
    if (!confirmedMapping) {
      const apiKey = process.env.ANTHROPIC_API_KEY;
      if (!apiKey) {
        return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 });
      }

      const sampleRows = records.slice(1, 6);
      const columnStats = summarizeColumns(records, headers);
      const { systemPrompt, userMessage } = buildMappingPrompt(headers, sampleRows, columnStats);

      const client = new Anthropic({ apiKey });
      const message = await client.messages.create({
        model: MAPPING_MODEL,
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: 'user', content: userMessage }],
      });

      const textBlock = message.content.find(b => b.type === 'text');
      if (!textBlock || textBlock.type !== 'text') {
        return NextResponse.json({ error: 'No response from AI' }, { status: 500 });
      }

      let mapping: ColumnMapping;
      try {
        mapping = parseMappingResponse(textBlock.text, headers.length);
      } catch {
        return NextResponse.json(
          { error: 'Failed to parse AI mapping', raw: textBlock.text },
          { status: 500 }
        );
      }

      if (!mapping.valid || (mapping.nameCol === null && mapping.firstNameCol === null && mapping.emailCol === null)) {
        return NextResponse.json({
          applied: false,
          phase: 'preview',
          valid: false,
          reason: mapping.reason || 'No name or email column could be identified in this file.',
          headers,
          mapping,
        });
      }

      const result = applyMapping(records, mapping);
      console.log(`[import-attendees] Preview — toImport=${result.importCount}, skippedNoShow=${result.skippedNoShow}, total=${result.totalDataRows}`);

      return NextResponse.json({
        applied: false,
        phase: 'preview',
        valid: true,
        reason: mapping.reason,
        headers,
        mapping,
        resolved: describeMapping(headers, mapping),
        preview: {
          totalRows: result.totalDataRows,
          toImport: result.importCount,
          skippedNoShow: result.skippedNoShow,
          hasAttendanceSignal: mapping.hasAttendanceSignal,
        },
      });
    }

    // ── Phase 2: apply the confirmed mapping ──────────────────────────────────
    const result = applyMapping(records, confirmedMapping);
    console.log(`[import-attendees] Applying mapping — toImport=${result.importCount}, skippedNoShow=${result.skippedNoShow}`);

    // An empty result is valid (e.g. a reimport where nobody checked in): it
    // clears the event's attendee list, mirroring the prior import behaviour.
    const attendeeIds = await upsertAttendees(result.attendees);
    console.log(`[import-attendees] Upserted ${attendeeIds.length} attendees`);

    const rawEventAttendees = deduplicateByAttendeeId(
      attendeeIds.map(aid => ({ attendeeId: aid, engagement: 'meaningful' as const }))
    );
    const eventAttendees = await recalculateEngagementFromBadges(rawEventAttendees, event.badgedUsers || []);

    // In-person: every stored row is a verified check-in (non-checked-in rows
    // were skipped by applyMapping). Virtual falls back to Zoom tiers or badges.
    const total = resolveAttendeeTotal({
      virtual: !!event.location?.virtual,
      hasZoomStats: !!event.zoomStats,
      eventAttendees,
      badgedAttendees: await countAttendeesWithBadges(eventAttendees, event.badgedUsers || []),
      currentTotal: event.report?.attendees?.total,
      totalIsManual: event.report?.attendees?.totalIsManual,
    });

    await updateEvent(id, {
      eventAttendees,
      report: {
        ...event.report,
        attendees: { ...event.report?.attendees, total },
      },
    } as never);

    console.log(`[import-attendees] Recalculating plans...`);
    await recalculatePlansForEvent(id);

    const premium = eventAttendees.filter(a => a.engagement === 'premium').length;
    const meaningful = eventAttendees.filter(a => a.engagement === 'meaningful').length;
    console.log(`[import-attendees] DONE — premium=${premium}, meaningful=${meaningful}`);

    return NextResponse.json({
      applied: true,
      premium,
      meaningful,
      low: 0,
      registered: 0,
      total: result.importCount,
      skippedNoShow: result.skippedNoShow,
    });
   } catch (err) {
     // Always return JSON: a thrown error would otherwise produce an empty-body
     // 500 that the client can't parse ("Unexpected end of JSON input").
     const message = err instanceof Error ? err.message : 'Unexpected error during import';
     console.error(`[import-attendees] ERROR: ${message}`, err);
     return NextResponse.json({ error: `Import failed: ${message}` }, { status: 500 });
   }
  });
}
