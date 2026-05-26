export interface SurveyExtraction {
  nps: number | null;
  csat: number | null;
  betterEquipped: number | null;
  reviews: { attendee: { name: string; email: string; company: string }; text: string }[];
  insights: { name: string; email: string; text: string }[];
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

export function buildSurveyPrompt(csvContent: string) {
  const systemPrompt = `You are a data extraction assistant. You receive raw CSV exports from event survey dashboards. These CSVs have irregular structure: section headers, mixed formats, and may be in Spanish or English.

Extract the following from the CSV:

1. **Reviews**: Free-text responses from attendees. The CSV typically has columns for name (e.g., "Nombre completo"), company (e.g., "Empresa"), email (e.g., "Correo corporativo"), and open-text feedback. Match each review to its author by row position. Skip empty, blank, or trivial responses (like "na", "-", single words). Only include the 3-5 most relevant, substantive reviews — specific, actionable feedback or meaningful praise. Do NOT include every response.
2. **Insights**: Synthesize 1-2 specific, practical takeaways from the open-text responses. Each insight should highlight a concrete technical learning, product feature discovery, or actionable realization. If attributable to a specific attendee (name/email), include that info. These are NOT summaries — they are real quotes or lightly polished genuine attendee comments. If there are no meaningful open-text responses, return an empty array.

Return ONLY valid JSON matching this exact shape:
{
  "nps": null,
  "csat": null,
  "betterEquipped": null,
  "reviews": [
    { "attendee": { "name": "", "email": "", "company": "" }, "text": "" }
  ],
  "insights": [
    { "name": "", "email": "", "text": "" }
  ]
}

Rules:
- Always set nps, csat, and betterEquipped to null — these are computed separately
- For reviews, skip empty or blank responses
- For insights, extract or lightly build 1-2 from the most specific/practical open-text responses
- Do NOT include any text outside the JSON object`;

  return {
    systemPrompt,
    userMessage: `Extract reviews and insights from this survey CSV export:\n\n${csvContent}`,
  };
}
