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
  premiumAttendees: { name: string; email: string; engagementPct: number }[];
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

2. ENGAGEMENT THRESHOLDS
   - For each participant, calculate their overlap with the effective window as a percentage of the window duration
   - Primary threshold: ≥50% of window = meaningful engagement
   - Secondary threshold: ≥75% of window = premium engagement

3. OUTPUT
   Return ONLY valid JSON matching this exact shape:
   {
     "effectiveWindow": { "start": "HH:MM AM/PM", "end": "HH:MM AM/PM" },
     "totalParticipants": <total count of all participants>,
     "meaningfulEngagement": <count with ≥50% overlap>,
     "premiumEngagement": <count with ≥75% overlap>,
     "attendanceRate": <premiumEngagement / totalParticipants * 100, rounded to 1 decimal>,
     "premiumAttendees": [
       { "name": "<name>", "email": "<email>", "engagementPct": <rounded to 1 decimal> }
     ]
   }

Rules:
- Times are on the same day; treat them as 12-hour clock with AM/PM
- Participants who joined before the window started count from the window start
- Participants who left after the window ended count through the window end
- Do NOT include any text outside the JSON object`;

  const userMessage = `Meeting: ${meetingTopic}
Meeting Start: ${meetingStart}
Effective Window Duration: ${durationMinutes} minutes

Participants (${participants.length} total):
${JSON.stringify(participants, null, 2)}`;

  return { systemPrompt, userMessage };
}
