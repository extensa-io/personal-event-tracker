import { parseCsvRecords } from '@/lib/attendee-mapping';
import type { computeZoomAnalysis } from '@/lib/zoom-analysis';

const normalize = (row: string[]) => row.map(value => value.trim().toLowerCase());
export function isZoomDurationCsv(content: string): boolean {
  return parseCsvRecords(content).slice(0, 10).some(row => {
    const headers = normalize(row);
    return headers.includes('name (original name)') && headers.includes('email') && headers.includes('total duration (minutes)') && headers.includes('guest');
  });
}

/** Duration-only exports cannot establish reconnect overlap or stayed-to-end.
 * Repeated emails use MAX, not SUM; cap to the exported meeting duration. */
export function analyzeZoomDurationCsv(content: string): Omit<ReturnType<typeof computeZoomAnalysis>, 'effectiveWindow'> & { effectiveWindow: null; durationMinutes: number; reportedParticipants?: number } {
  const rows = parseCsvRecords(content);
  const headerIndex = rows.findIndex(row => {
    const h = normalize(row);
    return h.includes('name (original name)') && h.includes('email') && h.includes('total duration (minutes)') && h.includes('guest');
  });
  if (headerIndex < 0) throw new Error('Duration report participant headers missing');
  const metaIndex = rows.findIndex(row => { const h = normalize(row); return h.includes('topic') && h.includes('duration (minutes)') && h.includes('participants'); });
  if (metaIndex < 0 || !rows[metaIndex + 1]) throw new Error('Duration report meeting summary missing');
  const metadata = normalize(rows[metaIndex]);
  const values = rows[metaIndex + 1];
  const durationMinutes = Number(values[metadata.indexOf('duration (minutes)')]);
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) throw new Error('Duration report requires a positive meeting duration');
  const reported = Number(values[metadata.indexOf('participants')]);
  const reportedParticipants = Number.isInteger(reported) && reported >= 0 ? reported : undefined;
  const headers = normalize(rows[headerIndex]);
  const nameCol = headers.indexOf('name (original name)'), emailCol = headers.indexOf('email'), durationCol = headers.indexOf('total duration (minutes)');
  const people = new Map<string, { name: string; email: string; minutes: number }>();
  let totalParticipants = 0, repeated = 0, excessive = 0, missingEmail = 0;
  for (const row of rows.slice(headerIndex + 1)) {
    if (row.every(value => !value.trim())) continue;
    if (row.length !== headers.length) throw new Error('Duration report contains malformed participant rows');
    totalParticipants++;
    const raw = row[durationCol].trim(), minutes = Number(raw);
    if (!raw || !Number.isFinite(minutes) || minutes < 0) throw new Error('Duration report contains invalid participant duration');
    const email = row[emailCol].trim().toLowerCase();
    if (minutes > durationMinutes) excessive++;
    if (!email) { missingEmail++; continue; }
    if (email.endsWith('@mongodb.com')) continue;
    const prior = people.get(email);
    if (prior) repeated++;
    people.set(email, { name: prior?.name || row[nameCol].trim(), email, minutes: Math.max(prior?.minutes ?? 0, Math.min(minutes, durationMinutes)) });
  }
  if (!people.size) throw new Error('No non-staff participants with email found');
  const attendees = [...people.values()].map(person => {
    const engagementPct = Math.round(person.minutes / durationMinutes * 1000) / 10;
    const tier = engagementPct >= 66 ? 'premium' as const : engagementPct >= 50 ? 'meaningful' as const : 'low' as const;
    return { name: person.name, email: person.email, engagementPct, tier };
  });
  const warnings = ['Duration-only export: no arrival window or stayed-to-end evidence. Engagement uses the exported meeting duration.'];
  if (repeated) warnings.push(`${repeated} repeated-email rows: longest reported duration used, not summed; overlap cannot be verified.`);
  if (excessive) warnings.push(`${excessive} rows exceed meeting duration; engagement capped at 100%.`);
  if (missingEmail) warnings.push(`${missingEmail} rows without email excluded; no name-based identity merging.`);
  if (reportedParticipants !== undefined && reportedParticipants !== totalParticipants) warnings.push(`Meeting summary reports ${reportedParticipants} participants; participant section contains ${totalParticipants} rows.`);
  const premiumEngagement = attendees.filter(person => person.tier === 'premium').length;
  return { effectiveWindow: null, durationMinutes, reportedParticipants, totalParticipants, analyzedParticipants: attendees.length,
    meaningfulEngagement: attendees.filter(person => person.tier !== 'low').length, premiumEngagement,
    attendanceRate: Math.round(premiumEngagement / attendees.length * 1000) / 10, warnings, attendees };
}
