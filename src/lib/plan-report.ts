import { quoteAttribution, type BadgeStats, type EventQuote } from '@/lib/report-scope';
import type { PlanCompletion } from '@/lib/plan-completion';

// Quote text is free-form attendee input, so it gets escaped before it lands in
// the report markup.
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export type ReportEvent = {
  name: string;
  date: string;
  location: string;
  status: string;
  attendees: number;
  badged: number;
  badges: number;
};

export type ReportAttendee = {
  name: string;
  email: string;
  participation: string;
  eventCount: number;
  badges: number;
  score: number;
  hybrid: boolean;
};

export function participation(events: { virtual: boolean }[]): string {
  const hasVirtual  = events.some(e => e.virtual);
  const hasInPerson = events.some(e => !e.virtual);
  if (hasVirtual && hasInPerson) return 'Hybrid';
  if (hasVirtual)  return 'Virtual';
  if (hasInPerson) return 'In-person';
  return '—';
}

export function buildReportHtml(
  planName: string,
  generatedAt: string,
  totalBadgesFromReports: number,
  uniqueBadgedCount: number,
  events: ReportEvent[],
  attendees: ReportAttendee[],
  includeAttendees: boolean,
  badges: BadgeStats[] = [],
  quotes: EventQuote[] = [],
  completion?: PlanCompletion
): string {
  const totalAttendees  = attendees.length;
  const hybridCount     = attendees.filter(a => a.hybrid).length;
  const inPersonCount   = attendees.filter(a => a.participation === 'In-person' || a.participation === 'Hybrid').length;
  const badgedCount     = uniqueBadgedCount;
  const multiEventCount = attendees.filter(a => a.eventCount > 1).length;

  const eventRows = events.map(e => `
    <tr>
      <td>${e.name}</td>
      <td>${e.date}</td>
      <td>${e.location}</td>
      <td class="num">${e.attendees > 0 ? e.attendees : '—'}</td>
      <td class="num">${e.badged > 0 ? e.badged : '—'}</td>
      <td class="num">${e.badges > 0 ? e.badges : '—'}</td>
      <td><span class="status status-${e.status.toLowerCase().replace(' ', '-')}">${e.status}</span></td>
    </tr>`).join('');

  const badgeRows = badges.map(b => `
    <tr class="group-row">
      <td class="bold">${b.name}</td>
      <td class="num bold">${b.totalEarned > 0 ? b.totalEarned : '—'}</td>
      <td class="num bold">${b.badgedAttendees > 0 ? b.badgedAttendees : '—'}</td>
    </tr>
    ${b.byEvent.map(ev => `
    <tr>
      <td class="sub muted">${ev.eventName} <span class="faint">· ${ev.date}</span></td>
      <td class="num">${ev.totalEarned > 0 ? ev.totalEarned : '—'}</td>
      <td class="num">${ev.badgedAttendees > 0 ? ev.badgedAttendees : '—'}</td>
    </tr>`).join('')}`).join('');

  const quoteBlocks = quotes.map(q => {
    const attribution = quoteAttribution(q);
    return `
    <blockquote class="quote">
      <p class="quote-text">${esc(q.text)}</p>
      <p class="quote-meta">${attribution ? `<strong>${esc(attribution)}</strong> · ` : ''}${esc(q.eventName)} <span class="faint">· ${esc(q.date)}</span></p>
    </blockquote>`;
  }).join('');

  const attendeeRows = attendees.map((a, i) => `
    <tr>
      <td class="num">${i + 1}</td>
      <td>${a.name}</td>
      <td class="muted">${a.email || '—'}</td>
      <td class="center">${a.participation}</td>
      <td class="num">${a.eventCount}</td>
      <td class="num">${a.badges > 0 ? a.badges : '—'}</td>
      <td class="num bold">${a.score}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${planName} — Enablement Report</title>
  <style>
    :root {
      --green:    #00ED64;
      --forest:   #023430;
      --evergreen:#001E2B;
      --mint:     #E3FCF7;
      --slate:    #5C6B75;
    }
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 13px;
      color: var(--evergreen);
      background: #fff;
      padding: 40px 48px;
      max-width: 1100px;
      margin: 0 auto;
    }

    /* Header */
    header {
      background: var(--evergreen);
      color: #fff;
      padding: 28px 32px;
      border-radius: 10px;
      margin-bottom: 32px;
    }
    header h1 { font-size: 24px; font-weight: 700; margin-bottom: 8px; }
    header .meta { font-size: 12px; color: rgba(255,255,255,0.6); }
    .chips { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
    .chip {
      background: rgba(255,255,255,0.12);
      color: #A7F3D0;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 11px;
    }

    /* Summary stats */
    .stats {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 14px;
      margin-bottom: 32px;
    }
    .stat {
      background: var(--mint);
      border-radius: 8px;
      padding: 16px;
    }
    .stat-value { font-size: 28px; font-weight: 700; color: var(--forest); }
    .stat-label { font-size: 11px; color: var(--slate); text-transform: uppercase; letter-spacing: .05em; margin-top: 2px; }

    .stat-completion { grid-column: 1 / -1; }
    .stat-detail { font-size: 12px; color: var(--slate); margin-top: 6px; }

    /* Section */
    section { margin-bottom: 32px; }
    section h2 {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: .08em;
      color: var(--slate);
      margin-bottom: 10px;
    }

    /* Tables */
    table { width: 100%; border-collapse: collapse; }
    thead tr { background: #F9FAFB; border-bottom: 2px solid #E5E7EB; }
    th {
      text-align: left;
      padding: 8px 12px;
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: .06em;
      color: var(--slate);
    }
    td { padding: 8px 12px; border-bottom: 1px solid #F3F4F6; vertical-align: middle; }
    tr:last-child td { border-bottom: none; }
    tbody tr:hover { background: #F9FAFB; }
    .num   { text-align: right; font-variant-numeric: tabular-nums; color: var(--slate); }
    .center { text-align: center; }
    .muted { color: var(--slate); }
    .bold  { font-weight: 700; color: var(--forest); }
    .faint { color: #9CA3AF; }
    .sub   { padding-left: 28px; font-size: 12px; }
    .group-row { background: #F9FAFB; }
    .caption { margin-top: 8px; font-size: 11px; color: var(--slate); line-height: 1.6; }
    .table-wrap { border: 1px solid #E5E7EB; border-radius: 0; overflow: hidden; border-left: none; border-right: none; }

    /* Quotes */
    .quote {
      border-left: 4px solid var(--green);
      background: var(--mint);
      border-radius: 0 6px 6px 0;
      padding: 12px 18px;
      margin-bottom: 10px;
    }
    .quote-text { font-size: 13px; color: var(--forest); line-height: 1.6; white-space: pre-line; }
    .quote-meta { font-size: 11px; color: var(--slate); margin-top: 6px; }
    .quote-meta strong { color: var(--forest); }

    /* Status badges */
    .status { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 500; }
    .status-completed   { background: #DCFCE7; color: #15803D; }
    .status-in-progress { background: #FEF3C7; color: #92400E; }
    .status-planned     { background: #DBEAFE; color: #1D4ED8; }

    /* Footer note */
    .note {
      margin-top: 40px;
      padding: 16px 20px;
      background: #F9FAFB;
      border-left: 3px solid var(--green);
      border-radius: 0 6px 6px 0;
      font-size: 12px;
      color: var(--slate);
      line-height: 1.7;
    }
    .note strong { color: var(--evergreen); }
    .generated {
      margin-top: 24px;
      text-align: right;
      font-size: 11px;
      color: #9CA3AF;
    }

    @media print {
      body { padding: 20px 24px; }
      .note { break-inside: avoid; }
      .quote { break-inside: avoid; }
      table { break-inside: auto; }
      tr { break-inside: avoid; }
    }
  </style>
</head>
<body>

<header>
  <h1>${planName}</h1>
</header>

<div class="stats">
  <div class="stat">
    <div class="stat-value">${totalAttendees}</div>
    <div class="stat-label">Unique attendees</div>
  </div>
  <div class="stat">
    <div class="stat-value">${badgedCount}</div>
    <div class="stat-label">Badged (unique)</div>
  </div>
  <div class="stat">
    <div class="stat-value">${totalBadgesFromReports}</div>
    <div class="stat-label">Total badges</div>
  </div>
  <div class="stat">
    <div class="stat-value">${inPersonCount}</div>
    <div class="stat-label">In-person</div>
  </div>
  <div class="stat">
    <div class="stat-value">${hybridCount}</div>
    <div class="stat-label">Hybrid</div>
  </div>
  <div class="stat">
    <div class="stat-value">${multiEventCount}</div>
    <div class="stat-label">Multi-event</div>
  </div>
  ${completion ? `
  <div class="stat stat-completion">
    <div class="stat-value">${completion.count}</div>
    <div class="stat-label">All events + all badges</div>
    <div class="stat-detail">${completion.eventCount > 0 && completion.badgeCount > 0
      ? `Attended all ${completion.eventCount} event${completion.eventCount === 1 ? '' : 's'} and earned all ${completion.badgeCount} unique badge${completion.badgeCount === 1 ? '' : 's'} · ${completion.score} points`
      : 'Completion requires at least one event and one configured badge.'}</div>
  </div>` : ''}
</div>

<section>
  <h2>Events</h2>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Date</th>
          <th>Location</th>
          <th style="text-align:right">Attendees</th>
          <th style="text-align:right">Badged</th>
          <th style="text-align:right">Badges</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>${eventRows}</tbody>
    </table>
  </div>
</section>

${badges.length > 0 ? `
<section>
  <h2>Badges earned — by badge and event</h2>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Badge / Event</th>
          <th style="text-align:right">Total earned</th>
          <th style="text-align:right">Badged attendees</th>
        </tr>
      </thead>
      <tbody>${badgeRows}</tbody>
    </table>
  </div>
  <p class="caption">
    Indented rows show the events where each badge was earned. Badged attendees count each
    person once per badge across the plan, so a badge row can be lower than the sum of its events.
  </p>
</section>` : ''}

${quotes.length > 0 ? `
<section>
  <h2>Insights and reviews (${quotes.length})</h2>
  ${quoteBlocks}
</section>` : ''}

${includeAttendees ? `
<section>
  <h2>Attendees (${totalAttendees}) — sorted by score</h2>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th style="text-align:right">#</th>
          <th>Name</th>
          <th>Email</th>
          <th style="text-align:center">Participation</th>
          <th style="text-align:right">Events</th>
          <th style="text-align:right">Badges</th>
          <th style="text-align:right">Score</th>
        </tr>
      </thead>
      <tbody>${attendeeRows}</tbody>
    </table>
  </div>
</section>` : ''}

${includeAttendees ? `
<div class="note">
  <strong>Score formula:</strong><br/>
  Score = <em>Events component</em> + <em>Badges component</em><br/>
  &nbsp;&nbsp;• <strong>Events:</strong> 1 + (number of events attended) — contributes only if attended ≥ 1 event<br/>
  &nbsp;&nbsp;• <strong>Badges:</strong> 2 + (number of badges earned) — contributes only if earned ≥ 1 badge<br/>
  A score of 0 is assigned if neither component applies.
</div>` : ''}

<div class="generated">Enablement Plan Report · ${generatedAt}</div>

</body>
</html>`;
}
