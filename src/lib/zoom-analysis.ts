export interface ZoomParticipant {
  name: string;
  email: string;
  joinTime: string;
  leaveTime: string;
}

type Tier = 'premium' | 'meaningful' | 'low';

function clockMinutes(raw: string): number {
  const match = raw.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)/i);
  if (!match) throw new Error(`Invalid Zoom time: ${raw}`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 1 || hour > 12 || minute > 59) throw new Error(`Invalid Zoom time: ${raw}`);
  return (hour % 12 + (match[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + minute;
}

function displayTime(total: number): string {
  const clock = ((total % 1440) + 1440) % 1440;
  const hour = Math.floor(clock / 60);
  return `${hour % 12 || 12}:${String(clock % 60).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
}

/** Uses only the export's clock: no browser timezone or event startTime.
 * Each external identity contributes its first join once. Find the densest
 * rolling five-minute arrival wave, then use its median minute as the start.
 * Reconnect intervals are unioned before scoring so overlapping connections
 * don't inflate engagement and separate visits aren't discarded.
 */
export function computeZoomAnalysis(participants: ZoomParticipant[], durationMinutes: number) {
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new Error('Zoom analysis requires a positive duration');
  }
  if (!participants.length) throw new Error('No Zoom participants found');

  const clocks = participants.map(p => ({ ...p, join: clockMinutes(p.joinTime), leave: clockMinutes(p.leaveTime) }));
  // Cut the circular clock at its largest gap, keeping a midnight-spanning
  // meeting continuous without relying on the machine's timezone.
  const joins = [...new Set(clocks.map(p => p.join))].sort((a, b) => a - b);
  let origin = joins[0];
  let largestGap = -1;
  for (let i = 0; i < joins.length; i++) {
    const next = joins[(i + 1) % joins.length];
    const gap = (i === joins.length - 1 ? next + 1440 : next) - joins[i];
    if (gap > largestGap) { largestGap = gap; origin = next; }
  }

  const people = new Map<string, { name: string; email: string; intervals: [number, number][] }>();
  for (const p of clocks) {
    const email = p.email.trim().toLowerCase();
    if (email.endsWith('@mongodb.com')) continue;
    const key = email || `name:${p.name.trim().toLowerCase()}`;
    const join = p.join < origin ? p.join + 1440 : p.join;
    let leave = p.leave < origin ? p.leave + 1440 : p.leave;
    if (leave < join) leave += 1440;
    const person = people.get(key) ?? { name: p.name, email, intervals: [] };
    person.intervals.push([join, leave]);
    people.set(key, person);
  }
  if (!people.size) throw new Error('No non-staff Zoom participants found');

  const firstJoins = [...people.values()].map(p => Math.min(...p.intervals.map(i => i[0]))).sort((a, b) => a - b);
  let bestStart = 0, bestEnd = 0, left = 0;
  for (let right = 0; right < firstJoins.length; right++) {
    while (firstJoins[right] - firstJoins[left] >= 5) left++;
    // Ties deliberately choose the earlier arrival wave.
    if (right - left > bestEnd - bestStart) { bestStart = left; bestEnd = right; }
  }
  const windowStart = firstJoins[Math.floor((bestStart + bestEnd) / 2)];
  const windowEnd = windowStart + durationMinutes;
  const warnings: string[] = [];
  const latestLeave = Math.max(...[...people.values()].flatMap(p => p.intervals.map(i => i[1])));
  if (windowEnd > latestLeave + 10) warnings.push('The selected duration ends more than 10 minutes after the last participant left. Check the duration before importing.');
  if (bestEnd - bestStart + 1 < Math.max(2, people.size * 0.1)) warnings.push('No strong arrival wave was found. Review the inferred window before importing.');

  const attendees = [...people.values()].map(p => {
    const intervals = p.intervals.slice().sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const interval of intervals) {
      const last = merged[merged.length - 1];
      if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1]);
      else merged.push([...interval]);
    }
    const overlap = merged.reduce((sum, [join, leave]) => sum + Math.max(0, Math.min(leave, windowEnd) - Math.max(join, windowStart)), 0);
    const engagementPct = Math.round(overlap / durationMinutes * 1000) / 10;
    const stayedToEnd = merged.some(([join, leave]) => join <= windowEnd && leave >= windowEnd);
    const tier: Tier = engagementPct >= 66 || (engagementPct >= 50 && stayedToEnd) ? 'premium' : engagementPct >= 50 ? 'meaningful' : 'low';
    return { name: p.name, email: p.email, engagementPct, tier };
  });
  const premiumEngagement = attendees.filter(a => a.tier === 'premium').length;
  return {
    effectiveWindow: { start: displayTime(windowStart), end: displayTime(windowEnd) },
    totalParticipants: participants.length,
    analyzedParticipants: attendees.length,
    meaningfulEngagement: attendees.filter(a => a.tier !== 'low').length,
    premiumEngagement,
    attendanceRate: Math.round(premiumEngagement / attendees.length * 1000) / 10,
    warnings,
    attendees,
  };
}
