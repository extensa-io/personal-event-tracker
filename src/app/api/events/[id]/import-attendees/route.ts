import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findEventById, updateEvent } from '@/server/repositories/eventRepository';
import { buildAttendeePrompt, AttendeeExtraction } from '@/lib/attendee-prompt';
import { upsertAttendees } from '@/server/repositories/attendeeRepository';

type RouteParams = { params: Promise<{ id: string }> };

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

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 });
    }

    const client = new Anthropic({ apiKey });
    const { systemPrompt, userMessage } = buildAttendeePrompt(csvContent);

    const message = await client.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 16384,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    const textBlock = message.content.find(b => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') {
      return NextResponse.json({ error: 'No response from AI' }, { status: 500 });
    }

    let extracted: AttendeeExtraction;
    try {
      let jsonText = textBlock.text.trim();
      if (jsonText.startsWith('```')) {
        jsonText = jsonText.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
      }
      extracted = JSON.parse(jsonText);
    } catch {
      return NextResponse.json(
        { error: 'Failed to parse AI response', raw: textBlock.text },
        { status: 500 }
      );
    }

    // Upsert attendees into the attendees collection
    const checkedIn = extracted.attendees.filter(a => a.status === 'checked_in');
    const registered = extracted.attendees.filter(a => a.status === 'registered');

    const checkedInIds = await upsertAttendees(checkedIn);
    const registeredIds = await upsertAttendees(registered);

    // Build event attendance records
    const eventAttendees = [
      ...checkedInIds.map(id => ({ attendeeId: id, status: 'checked_in' as const })),
      ...registeredIds.map(id => ({ attendeeId: id, status: 'registered' as const })),
    ];

    // Update event with attendance references and total count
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
      total: extracted.attendees.length,
    });
  });
}
