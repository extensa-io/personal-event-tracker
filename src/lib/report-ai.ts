import Anthropic from '@anthropic-ai/sdk';
import { ReportPromptContext } from '@/lib/report-scope';
import { ANTHROPIC_MODEL } from '@/lib/ai-model';

const MODEL = ANTHROPIC_MODEL;

function client(): Anthropic | null {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return new Anthropic({ apiKey });
}

function contextBlock(ctx: ReportPromptContext): string {
  const presenterLine = ctx.presenter
    ? `Presenter focus: ${ctx.presenter} — events shown have at least one session by this presenter. sessionCount per event reflects ONLY this presenter's sessions; badge counts (totalBadges, badgedAttendees) are also rescoped to this presenter's sessions.\n`
    : '';
  return `${presenterLine}Period: ${ctx.periodLabel}
Scope kind: ${ctx.scopeKind}
Aggregate stats:
${JSON.stringify(ctx.stats, null, 2)}

Events (${ctx.events.length} events, ${ctx.stats.sessionCount} sessions total):
${JSON.stringify(ctx.events, null, 2)}`;
}

function presenterClause(ctx: ReportPromptContext): string {
  return ctx.presenter
    ? ` The report focuses specifically on ${ctx.presenter}'s sessions; write in that frame and credit ${ctx.presenter} where appropriate.`
    : '';
}

const ACCURACY_RULES = `
Strict accuracy rules — violating any of these is a critical failure:
- Distinguish "events" (top-level groupings; the array length is stats.eventCount) from "sessions" (individual presentations within events; the total is stats.sessionCount). A single event may contain multiple sessions. Never use these terms interchangeably.
- Use the EXACT numbers from the provided data. Do not round, estimate, or invent figures.
- Treat null, missing, "-" or "—" values as "not measured" and either omit them silently or state clearly that they were not collected. NEVER fabricate a numeric value (including negatives) for a field that is null. NEVER claim a value was "excluded as a data error" unless the provided data shows the actual numeric value.
- If a metric (nps, csat, betterEquipped) is null on an event, that event simply did not collect that metric. Say "not collected for all events" if you need to qualify averages.
- In tables, a null metric is rendered as a single hyphen "-" and nothing else. Never write "not collected", "n/a", "N/A", or any other phrase inside a table cell.`;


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
  const system = `You write a concise, factual title for a MongoDB Developer Relations enablement report. Format: "MongoDB <Region or Topic> Enablement Report — <Period>". Keep it under 80 characters. No marketing language, no exclamations. Return ONLY the title text, no quotes, no commentary.${presenterClause(ctx)}${ACCURACY_RULES}`;
  return callClaude(system, contextBlock(ctx), 80);
}

export async function generateTeaser(ctx: ReportPromptContext): Promise<string> {
  const system = `You write a short, compelling teaser paragraph for a MongoDB Developer Relations enablement report. The teaser is shared alongside a link to the report — its job is to make someone want to open it. Lead with specific numbers and outcomes from the data provided. Be direct and concrete. No marketing fluff, no corporate jargon, no em dashes. Two to four sentences maximum. Return ONLY the teaser text, nothing else.${presenterClause(ctx)}${ACCURACY_RULES}`;
  return callClaude(system, contextBlock(ctx), 400);
}

export async function generateContent(ctx: ReportPromptContext): Promise<string> {
  const system = `You write the body content of a MongoDB Developer Relations enablement report in Markdown. Required sections in this order: (1) Executive Summary — 3-5 sentences with the headline numbers, MUST cite both events and sessions counts from stats.eventCount and stats.sessionCount; (2) Events — group events by their planName: one ### sub-heading per distinct planName (use the plan name verbatim) followed by a markdown table of that plan's events; finally one ### "Standalone events" sub-heading with a table of events whose planName is null. Each table has columns Event | Date | Location | Sessions | Attendees | Badged | Badges | NPS | CSAT | Better Equipped, one row per event using the exact numbers provided (the Location cell already reads "Virtual" for virtual events, so do not add a separate format column). Skip a plan sub-section if no events belong to it; skip the standalone sub-section if no events have planName null; (3) Results — NPS/CSAT/Better-Equipped averages and what they mean. Lead with numbers and outcomes from the data provided. No marketing fluff, no em dashes, no apologies, no preamble. Use ## for section headings and ### for the per-plan sub-headings; do not include an H1 (it would conflict with the report title shown above your content). Return ONLY the markdown, nothing else.${presenterClause(ctx)}${ACCURACY_RULES}`;
  return callClaude(system, contextBlock(ctx), 4096);
}
