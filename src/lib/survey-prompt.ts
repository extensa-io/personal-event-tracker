export interface SurveyExtraction {
  nps: number | null;
  csat: number | null;
  betterEquipped: number | null;
  reviews: { attendee: { name: string; email: string; company: string }; text: string }[];
  insights: { name: string; email: string; text: string }[];
}

// Parses NPS, CSAT, and betterEquipped deterministically from a Qualtrics-style
// raw response CSV (one row per respondent, 3 header rows).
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

  const headers = parseRow(lines[0]);
  const npsGroupIdx = headers.indexOf('Q2_NPS_GROUP');
  const q2Idx       = headers.indexOf('Q2');
  const q1Idx       = headers.indexOf('Q1');
  const q27Idx      = headers.indexOf('Q27');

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

  // NPS: prefer Q2_NPS_GROUP labels, fall back to Q2 numeric scores
  let nps: number | null = null;
  {
    let promoters = 0, detractors = 0, total = 0;
    for (const row of dataRows) {
      if (npsGroupIdx !== -1 && row[npsGroupIdx]) {
        const group = row[npsGroupIdx].toLowerCase();
        if (group === 'promoter')  { promoters++; total++; }
        else if (group === 'detractor') { detractors++; total++; }
        else if (group === 'passive')   { total++; }
      } else if (q2Idx !== -1 && row[q2Idx]) {
        const score = parseInt(row[q2Idx]);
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
  if (q1Idx !== -1) {
    let topTwo = 0, total = 0;
    for (const row of dataRows) {
      const val = row[q1Idx]?.toLowerCase() ?? '';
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
  if (q27Idx !== -1) {
    let topTwo = 0, total = 0;
    for (const row of dataRows) {
      const val = row[q27Idx]?.toLowerCase() ?? '';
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
