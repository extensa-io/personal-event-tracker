export interface ZoomParticipant {
  name: string;
  email: string;
  joinTime: string;
  leaveTime: string;
}

export interface ZoomAnalysis {
  effectiveWindow: { start: string; end: string };
  totalParticipants: number;
  meaningfulEngagement: number;
  premiumEngagement: number;
  attendanceRate: number;
  attendees: {
    name: string;
    email: string;
    engagementPct: number;
    tier: 'premium' | 'meaningful' | 'low';
  }[];
}

export function buildZoomPrompt(
  meetingTopic: string,
  meetingStart: string,
  durationMinutes: number,
  participants: ZoomParticipant[]
) {
  const systemPrompt = `You are a data analyst specializing in webinar and event engagement metrics.
Your task is to generate a professional engagement analysis report based on Zoom QoS attendance data.

CORE REQUIREMENTS:

1. DEFINE AN EFFECTIVE WINDOW
   - The effective window duration is provided (in minutes)
   - Identify the start time within the session that best represents when core content delivery began
   - Use the time when participant count was highest as the anchor point for the window start
   - The window must not start before the meeting start time

2. CLASSIFY EVERY PARTICIPANT into one of three tiers:
   - For each participant, calculate their overlap with the effective window as a percentage of the window duration
   - Also determine whether the participant stayed until the end of the window (leave time >= window end)
   - Tier "premium": (>=66% overlap) OR (>=50% overlap AND stayed until the end of the window)
   - Tier "meaningful": >=50% overlap but does NOT qualify as premium
   - Tier "low": <50% overlap (still attended, but low presence)

3. OUTPUT
   Return ONLY valid JSON matching this exact shape:
   {
     "effectiveWindow": { "start": "HH:MM AM/PM", "end": "HH:MM AM/PM" },
     "totalParticipants": <total count>,
     "meaningfulEngagement": <count with >=50% overlap (includes premium)>,
     "premiumEngagement": <count qualifying as premium>,
     "attendanceRate": <premiumEngagement / totalParticipants * 100, rounded to 1 decimal>,
     "attendees": [
       { "name": "<name>", "email": "<email>", "engagementPct": <rounded to 1 decimal>, "tier": "premium" | "meaningful" | "low" }
     ]
   }

Rules:
- Include ALL participants in the attendees array, regardless of tier
- Times are on the same day; treat them as 12-hour clock with AM/PM
- Participants who joined before the window started count from the window start
- Participants who left after the window ended count through the window end
- "Stayed to end" means leave time is at or after the window end time
- Do NOT include any text outside the JSON object`;

  const userMessage = `Meeting: ${meetingTopic}
Meeting Start: ${meetingStart}
Effective Window Duration: ${durationMinutes} minutes

Participants (${participants.length} total):
${JSON.stringify(participants, null, 2)}`;

  return { systemPrompt, userMessage };
}
