import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { withAuthorization } from '@/lib/auth';
import { Permissions } from '@/lib/permissions';

export async function POST(request: NextRequest) {
  return withAuthorization(request, Permissions.UPDATE, async () => {
    const { content } = await request.json();

    if (!content || typeof content !== 'string' || !content.trim()) {
      return NextResponse.json({ error: 'content is required' }, { status: 400 });
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 });
    }

    const client = new Anthropic({ apiKey });

    const message = await client.messages.create({
      model: 'claude-sonnet-4-5',
      max_tokens: 256,
      system: `You write a short, compelling teaser paragraph for a technical report. The teaser will be shared alongside a link to the report — its job is to make someone want to open it. Lead with specific numbers and outcomes. Be direct and concrete. No marketing fluff, no corporate jargon. Two to four sentences maximum. Return ONLY the teaser text, nothing else.`,
      messages: [{ role: 'user', content: `Write a teaser for this report:\n\n${content.slice(0, 6000)}` }],
    });

    const block = message.content.find(b => b.type === 'text');
    if (!block || block.type !== 'text') {
      return NextResponse.json({ error: 'No response from AI' }, { status: 500 });
    }

    return NextResponse.json({ teaser: block.text });
  });
}
