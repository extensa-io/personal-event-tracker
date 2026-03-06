export interface AttendeeExtraction {
  attendees: {
    name: string;
    email: string;
    company: string;
    jobTitle: string;
    status: 'checked_in' | 'registered';
  }[];
}

export function buildAttendeePrompt(csvContent: string) {
  const systemPrompt = `You extract attendee data from event guest list CSV exports. These CSVs come from event platforms and may have varying column structures and be in Spanish or English.

Extract each row into a normalized attendee record:
- **name**: Full name. If separate First Name / Last Name columns exist, combine them.
- **email**: Email address.
- **company**: Company or organization name.
- **jobTitle**: Job title or role.
- **status**: "checked_in" if the Status column says "Checked In" (or equivalent). "registered" for any other status like "Attending", "RSVP", "Registered", etc.

Return ONLY valid JSON matching this exact shape:
{
  "attendees": [
    { "name": "", "email": "", "company": "", "jobTitle": "", "status": "checked_in" }
  ]
}

Rules:
- Include ALL rows, do not skip any
- Normalize the status to exactly "checked_in" or "registered"
- Trim whitespace from all fields
- If a field is missing or empty, use an empty string
- Do NOT include any text outside the JSON object`;

  return {
    systemPrompt,
    userMessage: `Extract attendee data from this guest list CSV:\n\n${csvContent}`,
  };
}
