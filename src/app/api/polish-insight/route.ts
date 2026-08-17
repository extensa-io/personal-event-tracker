import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';
import { ANTHROPIC_MODEL } from '@/lib/ai-model';

export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { text } = await request.json();

    if (!text || typeof text !== 'string' || !text.trim()) {
      return NextResponse.json({ error: 'text is required' }, { status: 400 });
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 });
    }

    const client = new Anthropic({ apiKey });

    const message = await client.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: 512,
      system: `You polish raw attendee feedback into a concise, specific technical insight. Keep the original meaning and technical details intact. Make it sound like a genuine attendee quote — first person, conversational but clear. Fix grammar, remove filler, and tighten the language. Do NOT add information that wasn't in the original. Return ONLY the polished text, nothing else.`,
      messages: [{ role: 'user', content: text }],
    });

    const block = message.content.find(b => b.type === 'text');
    if (!block || block.type !== 'text') {
      return NextResponse.json({ error: 'No response from AI' }, { status: 500 });
    }

    return NextResponse.json({ text: block.text });
  });
}
