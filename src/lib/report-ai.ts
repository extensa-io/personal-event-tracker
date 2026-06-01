import Anthropic from '@anthropic-ai/sdk';
import { ReportPromptContext } from '@/lib/report-scope';

const MODEL = 'claude-sonnet-4-6';

function client(): Anthropic | null {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return new Anthropic({ apiKey });
}

function contextBlock(ctx: ReportPromptContext): string {
  const presenterLine = ctx.presenter
    ? `Presenter focus: ${ctx.presenter} — events and badge counts already filtered to this presenter's sessions.\n`
    : '';
  return `${presenterLine}Period: ${ctx.periodLabel}
Scope kind: ${ctx.scopeKind}
Aggregate stats:
${JSON.stringify(ctx.stats, null, 2)}

Events (${ctx.events.length}):
${JSON.stringify(ctx.events, null, 2)}`;
}

function presenterClause(ctx: ReportPromptContext): string {
  return ctx.presenter
    ? ` The report focuses specifically on ${ctx.presenter}'s sessions; write in that frame and credit ${ctx.presenter} where appropriate.`
    : '';
}

async function callClaude(system: string, user: string, maxTokens: number): Promise<string> {
  const c = client();
  if (!c) throw new Error('ANTHROPIC_API_KEY not configured');
  const message = await c.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
  });
  const block = message.content.find(b => b.type === 'text');
  if (!block || block.type !== 'text') throw new Error('No text response from AI');
  return block.text.trim();
}

export async function generateTitle(ctx: ReportPromptContext): Promise<string> {
  const system = `You write a concise, factual title for a MongoDB Developer Relations enablement report. Format: "MongoDB <Region or Topic> Enablement Report — <Period>". Keep it under 80 characters. No marketing language, no exclamations. Return ONLY the title text, no quotes, no commentary.${presenterClause(ctx)}`;
  return callClaude(system, contextBlock(ctx), 80);
}

export async function generateTeaser(ctx: ReportPromptContext): Promise<string> {
  const system = `You write a short, compelling teaser paragraph for a MongoDB Developer Relations enablement report. The teaser is shared alongside a link to the report — its job is to make someone want to open it. Lead with specific numbers and outcomes from the data provided. Be direct and concrete. No marketing fluff, no corporate jargon, no em dashes. Two to four sentences maximum. Return ONLY the teaser text, nothing else.${presenterClause(ctx)}`;
  return callClaude(system, contextBlock(ctx), 400);
}

export async function generateContent(ctx: ReportPromptContext): Promise<string> {
  const system = `You write the body content of a MongoDB Developer Relations enablement report in Markdown. Structure: an Executive Summary section (3-5 sentences with the headline numbers), an Events section (a markdown table summarizing each event), and a Results section (NPS/CSAT/Better-Equipped scores and what they mean). Lead with numbers and outcomes from the data provided. No marketing fluff, no em dashes, no apologies, no preamble. Use ## for section headings; do not include an H1 (it would conflict with the report title shown above your content). Return ONLY the markdown, nothing else.${presenterClause(ctx)}`;
  return callClaude(system, contextBlock(ctx), 4096);
}
