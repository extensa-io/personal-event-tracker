export interface SurveyExtraction {
  nps: number | null;
  csat: number | null;
  betterEquipped: number | null;
  reviews: { attendee: { name: string; email: string; company: string }; text: string }[];
  insights: { name: string; email: string; text: string }[];
}

export function buildSurveyPrompt(csvContent: string) {
  const systemPrompt = `You are a data extraction assistant. You receive raw CSV exports from event survey dashboards. These CSVs have irregular structure: section headers, mixed formats, and may be in Spanish or English.

Extract the following metrics from the CSV:

1. **NPS** (Net Promoter Score): A number, typically -100 to 100, expressed as a whole number (e.g. 97, not 0.97).
   - If the CSV is a **raw response export** (one row per respondent), look for a column containing individual 0–10 scores (e.g. "Q2", "NPS score") or an NPS group label column (e.g. "Q2_NPS_GROUP", "NPS_GROUP") with values like "Promoter", "Passive", "Detractor". Calculate: NPS = round(((Promoters − Detractors) / Total responses) × 100). Promoters = score 9–10, Detractors = score 0–6, Passives = 7–8.
   - If the CSV is a **pre-aggregated summary**, look for a pre-computed NPS label/value directly.
2. **CSAT** (Customer Satisfaction): Sum the top-2 positive response percentages (e.g., "Very Satisfied" + "Satisfied", or "Muy satisfecho" + "Satisfecho"). Return as a whole number (e.g., 100 if 85% + 15%).
3. **Better Equipped**: Sum the top-2 agreement percentages (e.g., "Strongly Agree" + "Agree", or "Totalmente de acuerdo" + "De acuerdo"). Look for questions about feeling better equipped, more prepared, or similar. Return as a whole number.
4. **Reviews**: Free-text responses from attendees. The CSV typically has separate sections for names (e.g., "Nombre completo"), companies (e.g., "Empresa"), emails (e.g., "Correo corporativo"), and open-text feedback — all as parallel lists where the Nth entry in each section corresponds to the same respondent. Match each review text to its author by correlating list positions across these sections. Skip empty, blank, or trivial responses (like "na", "-", single words like "Claro"). Only include the 3-5 most relevant, substantive reviews — ones that provide specific, actionable feedback or meaningful praise. Do NOT include every response.
6. **Insights**: Synthesize 1-2 specific, practical takeaways from the open-text survey responses. Each insight should highlight a concrete technical learning, product feature discovery, or actionable realization that an attendee expressed. If you can attribute it to a specific attendee (name/email), include that info. These are NOT summaries — they are real quotes or lightly polished versions of genuine attendee comments that capture specific value. Examples: "A really practical takeaway was the importance of the $set operator in update operations." or "Atlas makes vector search so much easier than a separate vector DB." If there are no meaningful open-text responses, return an empty array.

Return ONLY valid JSON matching this exact shape:
{
  "nps": <number or null>,
  "csat": <number or null>,
  "betterEquipped": <number or null>,
  "reviews": [
    { "attendee": { "name": "", "email": "", "company": "" }, "text": "" }
  ],
  "insights": [
    { "name": "", "email": "", "text": "" }
  ]
}

Rules:
- Use null for any metric you cannot find
- Round percentages to whole numbers
- For CSAT and betterEquipped, sum the top-2 positive categories only
- For reviews, skip empty or blank responses
- For insights, extract or lightly build 1-2 from the most specific/practical open-text responses
- Do NOT include any text outside the JSON object`;

  return {
    systemPrompt,
    userMessage: `Extract metrics from this survey CSV export:\n\n${csvContent}`,
  };
}
