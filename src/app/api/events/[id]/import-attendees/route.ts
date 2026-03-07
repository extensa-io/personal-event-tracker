import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findEventById, updateEvent } from '@/server/repositories/eventRepository';
import { upsertAttendees } from '@/server/repositories/attendeeRepository';
import { buildZoomPrompt, ZoomAnalysis, ZoomParticipant } from '@/lib/zoom-prompt';

type RouteParams = { params: Promise<{ id: string }> };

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

function resolveField(row: Record<string, string>, candidates: string[]): string {
  for (const key of candidates) {
    if (row[key] !== undefined && row[key] !== '') return row[key].trim();
  }
  return '';
}

function resolveName(row: Record<string, string>): string {
  const full = resolveField(row, ['Full Name', 'full name']);
  if (full) return full;
  const first = resolveField(row, ['First Name', 'first name']);
  const last = resolveField(row, ['Last Name', 'last name']);
  return [first, last].filter(Boolean).join(' ');
}

function resolveStatus(row: Record<string, string>): 'checked_in' | 'registered' {
  const raw = resolveField(row, ['Status', 'status']).toLowerCase();
  return raw === 'checked in' || raw === 'checked_in' ? 'checked_in' : 'registered';
}

// ─── Zoom QoS CSV detection & parsing ────────────────────────────────────────

function isZoomQosCsv(lines: string[]): boolean {
  return lines.length > 0 && parseRow(lines[0])[0]?.trim() === 'Meeting ID';
}

function extractTimeString(raw: string): string {
  // Leave time can be "10:14:29 AM(reason text...)" — extract just the time
  const match = raw.match(/^(\d{1,2}:\d{2}(?::\d{2})?\s*[AaPp][Mm])/);
  return match ? match[1].trim() : raw.trim();
}

function parseZoomCsv(lines: string[]): {
  topic: string;
  meetingStart: string;
  participants: ZoomParticipant[];
} {
  // Row 0: meeting headers, Row 1: meeting values
  const metaValues = parseRow(lines[1]);
  const topic = metaValues[1] || 'Webinar';
  const meetingStart = metaValues[10] || '';

  // Find the participant header row (starts with "Participant")
  const headerIdx = lines.findIndex(l => parseRow(l)[0]?.trim() === 'Participant');
  if (headerIdx === -1) return { topic, meetingStart, participants: [] };

  const headers = parseRow(lines[headerIdx]);
  const joinCol = headers.indexOf('Join Time');
  const leaveCol = headers.indexOf('Leave Time');

  const participants: ZoomParticipant[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const row = parseRow(lines[i]);
    if (!row[0]?.trim()) continue;
    participants.push({
      name: row[0].trim(),
      email: row[1]?.trim() || '',
      joinTime: extractTimeString(row[joinCol] || ''),
      leaveTime: extractTimeString(row[leaveCol] || ''),
    });
  }

  return { topic, meetingStart, participants };
}

// ─── Route handler ────────────────────────────────────────────────────────────

export async function POST(request: NextRequest, { params }: RouteParams) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { id } = await params;
    const event = await findEventById(id);

    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const body = await request.json();
    const { csvContent } = body;

    if (!csvContent || typeof csvContent !== 'string') {
      return NextResponse.json({ error: 'csvContent is required' }, { status: 400 });
    }

    const lines = csvContent.split(/\r?\n/).filter(l => l.trim());

    // ── Zoom QoS branch ──────────────────────────────────────────────────────
    if (isZoomQosCsv(lines)) {
      const apiKey = process.env.ANTHROPIC_API_KEY;
      if (!apiKey) {
        return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 });
      }

      const { topic, meetingStart, participants } = parseZoomCsv(lines);
      const durationHours = event.duration?.hours ?? 1;
      const durationMinutes = (durationHours * 60) + (event.duration?.minutes ?? 0);
      const effectiveDuration = durationMinutes > 0 ? durationMinutes : 60;

      const { systemPrompt, userMessage } = buildZoomPrompt(topic, meetingStart, effectiveDuration, participants);
      const client = new Anthropic({ apiKey });

      const message = await client.messages.create({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 8192,
        system: systemPrompt,
        messages: [{ role: 'user', content: userMessage }],
      });

      const textBlock = message.content.find(b => b.type === 'text');
      if (!textBlock || textBlock.type !== 'text') {
        return NextResponse.json({ error: 'No response from AI' }, { status: 500 });
      }

      let analysis: ZoomAnalysis;
      try {
        let jsonText = textBlock.text.trim();
        if (jsonText.startsWith('```')) {
          jsonText = jsonText.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
        }
        analysis = JSON.parse(jsonText);
      } catch {
        return NextResponse.json({ error: 'Failed to parse AI response', raw: textBlock.text }, { status: 500 });
      }

      // Import premium attendees (≥75% engagement) as checked_in
      const premiumAttendees = (analysis.premiumAttendees || []).map(a => ({
        name: a.name,
        email: a.email,
        company: '',
        jobTitle: '',
        status: 'checked_in' as const,
      }));

      const checkedInIds = await upsertAttendees(premiumAttendees);
      const eventAttendees = checkedInIds.map(aid => ({ attendeeId: aid, status: 'checked_in' as const }));

      const zoomStats = {
        effectiveWindow: analysis.effectiveWindow,
        totalParticipants: analysis.totalParticipants,
        meaningfulEngagement: analysis.meaningfulEngagement,
        premiumEngagement: analysis.premiumEngagement,
        attendanceRate: analysis.attendanceRate,
        importedAt: new Date().toISOString(),
      };

      await updateEvent(id, {
        eventAttendees,
        zoomStats,
        report: {
          ...event.report,
          attendees: {
            ...event.report?.attendees,
            total: analysis.premiumEngagement,
          },
        },
      } as never);

      return NextResponse.json({
        checkedIn: analysis.premiumEngagement,
        registered: 0,
        total: analysis.totalParticipants,
        zoomStats,
      });
    }

    // ── Regular guest list CSV branch ─────────────────────────────────────────
    const headers = parseRow(lines[0]);
    const rows = lines.slice(1).map(line => {
      const values = parseRow(line);
      const row: Record<string, string> = {};
      headers.forEach((h, i) => { row[h] = values[i] ?? ''; });
      return row;
    });

    if (rows.length === 0) {
      return NextResponse.json({ error: 'No data rows found in CSV' }, { status: 400 });
    }

    const attendees = rows.map(row => ({
      name: resolveName(row),
      email: resolveField(row, ['Email', 'email']),
      company: resolveField(row, ['Custom: Company', 'Company', 'company']),
      jobTitle: resolveField(row, ['Custom: Job Title', 'Job Title', 'job title']),
      status: resolveStatus(row),
    })).filter(a => a.name || a.email);

    const checkedIn = attendees.filter(a => a.status === 'checked_in');
    const registered = attendees.filter(a => a.status === 'registered');

    const checkedInIds = await upsertAttendees(checkedIn);
    const registeredIds = await upsertAttendees(registered);

    const eventAttendees = [
      ...checkedInIds.map(aid => ({ attendeeId: aid, status: 'checked_in' as const })),
      ...registeredIds.map(aid => ({ attendeeId: aid, status: 'registered' as const })),
    ];

    await updateEvent(id, {
      eventAttendees,
      report: {
        ...event.report,
        attendees: {
          ...event.report?.attendees,
          total: checkedIn.length,
        },
      },
    } as never);

    return NextResponse.json({
      checkedIn: checkedIn.length,
      registered: registered.length,
      total: attendees.length,
    });
  });
}
