import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { findEventById } from '@/server/repositories/eventRepository';
import { buildSurveyPrompt, parseSurveyMetrics, SurveyExtraction } from '@/lib/survey-prompt';
import { ANTHROPIC_MODEL } from '@/lib/ai-model';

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
    const { systemPrompt, userMessage } = buildSurveyPrompt(csvContent, {
      eventName: event.name,
      sessions: (event.sessions || []).map(session => ({
        title: session.presentation?.name || 'Untitled session',
        presenter: session.presenter?.name || 'Unknown presenter',
      })),
    });

    const message = await client.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    const textBlock = message.content.find(b => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') {
      return NextResponse.json({ error: 'No response from AI' }, { status: 500 });
    }

    let extracted: SurveyExtraction;
    try {
      let jsonText = textBlock.text.trim();
      // Strip markdown code fences if present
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

    // Override numeric metrics with deterministic parsing — never trust the AI for these
    const parsed = parseSurveyMetrics(csvContent);
    const result: SurveyExtraction = {
      ...extracted,
      nps:            parsed.nps            ?? extracted.nps,
      csat:           parsed.csat           ?? extracted.csat,
      betterEquipped: parsed.betterEquipped ?? extracted.betterEquipped,
    };

    return NextResponse.json(result);
  });
}
