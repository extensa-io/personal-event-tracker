export interface SurveyReview {
  attendee: { name: string; email: string; company: string };
  text: string;
  /** The original response, when the AI made light edits for clarity. */
  sourceText?: string;
  /** The session the response appears to refer to. */
  sessionTitle?: string;
}

export interface SurveyInsight {
  name: string;
  email: string;
  text: string;
  evidenceCount?: number;
  category?: 'strength' | 'improvement';
}

export interface SurveyExtraction {
  nps: number | null;
  csat: number | null;
  betterEquipped: number | null;
  reviews: SurveyReview[];
  insights: SurveyInsight[];
}

// Parses NPS, CSAT, and betterEquipped deterministically from a Qualtrics-style
// raw response CSV (3 header rows, then one row per respondent). Columns are
// resolved by matching against the human-readable description row (row 2)
// rather than QID positions, so the parser survives Qualtrics re-numbering.
export function parseSurveyMetrics(csvContent: string): Pick<SurveyExtraction, 'nps' | 'csat' | 'betterEquipped'> {
  const lines = csvContent.split('\n');
  if (lines.length < 4) return { nps: null, csat: null, betterEquipped: null };

  const parseRow = (line: string): string[] => {
    const fields: string[] = [];
    let cur = '';
    let inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { fields.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    fields.push(cur.trim());
    return fields;
  };

  const descriptions = parseRow(lines[1]).map(d => d.toLowerCase());

  // Find column index whose description matches any of the given phrases.
  const findColByDescription = (phrases: string[]): number => {
    for (let i = 0; i < descriptions.length; i++) {
      const d = descriptions[i];
      if (!d) continue;
      if (phrases.some(p => d.includes(p))) return i;
    }
    return -1;
  };

  const csatIdx = findColByDescription([
    'how satisfied',
    'qué tan satisfecho',
    'cuán satisfecho',
    'qué tan satisfecha',
  ]);
  const betterEquippedIdx = findColByDescription([
    'better equipped',
    'mejor preparado',
    'mejor equipado',
  ]);
  const npsIdx = findColByDescription([
    'how likely',
    'likely to recommend',
    'qué tan probable',
    'recomendaría',
    'recomendarías',
  ]);

  // Collect only data rows: skip first 3 header rows, skip multi-line continuations
  // (detect a valid data row by checking for a date in column 0)
  const dataRows: string[][] = [];
  for (let i = 3; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const row = parseRow(lines[i]);
    if (row[0] && /^\d{4}-\d{2}-\d{2}/.test(row[0])) {
      dataRows.push(row);
    }
  }

  // NPS: accept either a promoter/passive/detractor label or a 0-10 numeric score.
  let nps: number | null = null;
  if (npsIdx !== -1) {
    let promoters = 0, detractors = 0, total = 0;
    for (const row of dataRows) {
      const raw = row[npsIdx];
      if (!raw) continue;
      const label = raw.toLowerCase();
      if (label === 'promoter')        { promoters++; total++; }
      else if (label === 'detractor')  { detractors++; total++; }
      else if (label === 'passive')    { total++; }
      else {
        const score = parseInt(raw);
        if (!isNaN(score)) {
          total++;
          if (score >= 9) promoters++;
          else if (score <= 6) detractors++;
        }
      }
    }
    if (total > 0) nps = Math.round(((promoters - detractors) / total) * 100);
  }

  // CSAT: top-2 = "Muy satisfecho" + "Satisfecho" (or English equivalents)
  let csat: number | null = null;
  if (csatIdx !== -1) {
    let topTwo = 0, total = 0;
    for (const row of dataRows) {
      const val = row[csatIdx]?.toLowerCase() ?? '';
      if (!val) continue;
      total++;
      if (val === 'muy satisfecho' || val === 'satisfecho' ||
          val === 'very satisfied'  || val === 'satisfied') {
        topTwo++;
      }
    }
    if (total > 0) csat = Math.round((topTwo / total) * 100);
  }

  // Better Equipped: top-2 = "Totalmente de acuerdo" + "De acuerdo" (or English)
  let betterEquipped: number | null = null;
  if (betterEquippedIdx !== -1) {
    let topTwo = 0, total = 0;
    for (const row of dataRows) {
      const val = row[betterEquippedIdx]?.toLowerCase() ?? '';
      if (!val) continue;
      total++;
      if (val === 'totalmente de acuerdo' || val === 'de acuerdo' ||
          val === 'strongly agree'         || val === 'agree') {
        topTwo++;
      }
    }
    if (total > 0) betterEquipped = Math.round((topTwo / total) * 100);
  }

  return { nps, csat, betterEquipped };
}

export interface SurveySessionContext {
  eventName: string;
  sessions: { title: string; presenter: string }[];
}

export function buildSurveyPrompt(csvContent: string, context?: SurveySessionContext) {
  const sessionContext = context?.sessions.length
    ? `\n\nTarget sessions (select feedback for these sessions only when the response clearly refers to one):\n${context.sessions.map(s => `- ${s.title} — presented by ${s.presenter}`).join('\n')}`
    : '';

  const systemPrompt = `You are a careful survey analyst. You receive raw CSV exports from event survey dashboards. The CSV may contain section headers, mixed formats, and Spanish or English text.${sessionContext}

Reviews and insights are deliberately different outputs.

1. REVIEWS — public-facing attendee quotes about the target sessions:
- Select at most 3 substantive responses specifically about a target session. Prefer concrete technical learning, examples, clarity, delivery, or practical value.
- Exclude event-level, venue, catering, networking, logistics, and ambiguous comments.
- Exclude generic praise such as "great", "excellent", "very informative", "good session", or "everything was great" unless it contains specific supporting detail.
- Keep the attendee's meaning and voice. You may fix grammar, remove filler, and shorten repetition, but never invent or strengthen a claim.
- Never combine separate attendees. Do not turn vague praise into a specific technical statement.
- Include specific mixed or constructive feedback when it is honest and useful; reviews do not need to be uniformly positive.
- Include sourceText when text was edited, and sessionTitle only when the session association is reasonably clear.

2. INSIGHTS — internal, actionable takeaways:
- Synthesize 1-3 patterns from the relevant responses, including what worked and what should improve.
- Write in third person, not as an attendee quote and not in first person.
- Each insight must be supported by one or more responses and should name a concrete topic, delivery choice, confusion, or next action.
- Do not duplicate a review or merely restate a metric. Return an empty array when the responses do not support a meaningful takeaway.

Return ONLY valid JSON matching this shape:
{
  "nps": null,
  "csat": null,
  "betterEquipped": null,
  "reviews": [
    { "attendee": { "name": "", "email": "", "company": "" }, "text": "", "sourceText": "", "sessionTitle": "" }
  ],
  "insights": [
    { "name": "", "email": "", "text": "", "evidenceCount": 1, "category": "strength" }
  ]
}

Rules:
- Always set nps, csat, and betterEquipped to null — these are computed separately.
- Match each response to its author by row position.
- Skip empty, blank, trivial, and non-session responses.
- For insights, leave name and email empty: insights are syntheses, not attributed quotes.
- Do not include any text outside the JSON object.`;

  return {
    systemPrompt,
    userMessage: `Analyze this survey for ${context?.eventName || 'the event'}. Extract only evidence-supported session reviews and internal insights.\n\n${csvContent}`,
  };
}
