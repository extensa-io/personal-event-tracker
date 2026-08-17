// AI-assisted attendee CSV mapping.
//
// Event registration / guest-list exports never settle on a stable format: column
// order changes, the check-in signal moves between a boolean column and an RSVP
// status, headers contain embedded newlines, and there is often an unlabelled
// notes column. Instead of hard-coding header names, we let Claude analyse the
// header row + a few sample rows and return a column mapping (by index). The
// actual row parsing and DB writes stay deterministic — the AI only decides
// "which column means what", never the attendee data itself.

// ─── Robust CSV parsing ────────────────────────────────────────────────────────

// Parses CSV into records, correctly handling quoted fields that span multiple
// physical lines (the Manulife/Splash exports put multi-paragraph survey
// questions inside a single quoted header cell). A naive split('\n') shatters
// those cells and misaligns every column — this state machine does not.
export function parseCsvRecords(content: string): string[][] {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let inQuotes = false;

  const endField = () => { record.push(field); field = ''; };
  const endRecord = () => { endField(); records.push(record); record = []; };

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') { field += '"'; i++; } // escaped quote
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\r') {
      if (content[i + 1] === '\n') i++; // CRLF
      endRecord();
    } else if (ch === '\n') {
      endRecord();
    } else {
      field += ch;
    }
  }
  // flush the final field/record unless the file ended on a clean newline
  if (field !== '' || record.length > 0) endRecord();

  // drop records that are entirely empty (trailing blank lines)
  return records.filter(r => r.some(c => c.trim() !== ''));
}

// Collapse embedded newlines / runs of whitespace so a multi-line header cell
// renders as a single readable label.
export function cleanHeader(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

// ─── Mapping shape ─────────────────────────────────────────────────────────────

export interface ColumnMapping {
  valid: boolean;            // false only when there is no usable identity column
  reason: string;            // human-readable verdict / warnings
  nameCol: number | null;    // full-name column, if present
  firstNameCol: number | null;
  lastNameCol: number | null;
  emailCol: number | null;
  companyCol: number | null;
  jobTitleCol: number | null;
  attendanceCol: number | null;     // column signalling actual attendance / check-in
  attendedValues: string[];         // values in attendanceCol that mean "attended"
  hasAttendanceSignal: boolean;     // false → file is registrations only
}

export interface AttendeeRow {
  name: string;
  email: string;
  company: string;
  jobTitle: string;
}

export interface MappingResult {
  attendees: AttendeeRow[];   // rows to import (checked-in, or all when no signal)
  totalDataRows: number;
  importCount: number;
  skippedNoShow: number;      // rows present but not checked in
}

// ─── Deterministic apply ───────────────────────────────────────────────────────

const cellAt = (record: string[], idx: number | null): string =>
  idx !== null && idx >= 0 && idx < record.length ? (record[idx] ?? '').trim() : '';

function resolveRowName(record: string[], m: ColumnMapping): string {
  const full = cellAt(record, m.nameCol);
  if (full) return full;
  const first = cellAt(record, m.firstNameCol);
  const last = cellAt(record, m.lastNameCol);
  return [first, last].filter(Boolean).join(' ');
}

// Applies a confirmed mapping to the parsed records and returns the attendees to
// import plus preview counts. Decision rules baked in:
//   - non-checked-in rows are skipped entirely (not imported as no-shows)
//   - when there is no attendance signal, every identifiable row is imported as
//     an attendee (registration-only files are treated as attendance)
export function applyMapping(records: string[][], mapping: ColumnMapping): MappingResult {
  const dataRecords = records.slice(1); // records[0] is the header
  const attendedSet = new Set(mapping.attendedValues.map(v => v.toLowerCase().trim()));

  const attendees: AttendeeRow[] = [];
  let totalDataRows = 0;
  let skippedNoShow = 0;

  for (const record of dataRecords) {
    const name = resolveRowName(record, mapping);
    const email = cellAt(record, mapping.emailCol);
    if (!name && !email) continue; // blank/spacer row — not a real registrant

    totalDataRows++;

    if (mapping.hasAttendanceSignal && mapping.attendanceCol !== null) {
      const val = cellAt(record, mapping.attendanceCol).toLowerCase();
      if (!attendedSet.has(val)) { skippedNoShow++; continue; }
    }

    attendees.push({
      name,
      email,
      company: cellAt(record, mapping.companyCol),
      jobTitle: cellAt(record, mapping.jobTitleCol),
    });
  }

  return { attendees, totalDataRows, importCount: attendees.length, skippedNoShow };
}

// Human-readable summary of how the AI mapped the columns, for the preview panel.
export function describeMapping(headers: string[], m: ColumnMapping) {
  const label = (idx: number | null): string | null =>
    idx !== null && idx >= 0 && idx < headers.length ? (headers[idx] || `Column ${idx + 1}`) : null;

  const name = m.nameCol !== null
    ? label(m.nameCol)
    : [label(m.firstNameCol), label(m.lastNameCol)].filter(Boolean).join(' + ') || null;

  return {
    name,
    email: label(m.emailCol),
    company: label(m.companyCol),
    jobTitle: label(m.jobTitleCol),
    attendance: m.hasAttendanceSignal && m.attendanceCol !== null
      ? `${label(m.attendanceCol)} (attended = ${m.attendedValues.join(' / ') || '?'})`
      : null,
  };
}

// ─── Prompt ────────────────────────────────────────────────────────────────────

// Per-column inventory of the distinct values across EVERY data row.
//
// Sample rows alone are not enough to spot the attendance signal: exports are
// often ordered so the first rows are all no-shows, leaving the check-in column
// blank exactly where the model looks (the Bogotá export marks 94 of 183 rows,
// none in the first five). A whole-file value census makes a sparse column
// unmistakable.
export function summarizeColumns(records: string[][], headers: string[]) {
  const dataRecords = records.slice(1);
  return headers.map((_, i) => {
    const values = new Map<string, number>();
    let filled = 0;
    for (const record of dataRecords) {
      const v = cleanHeader(record[i] ?? '');
      if (!v) continue;
      filled++;
      if (values.size < 40) values.set(v, (values.get(v) ?? 0) + 1);
    }
    const distinct = [...values.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([v, n]) => `${JSON.stringify(v.slice(0, 40))} ×${n}`);
    return { index: i, filled, total: dataRecords.length, distinct, distinctCount: values.size };
  });
}

export function buildMappingPrompt(
  headers: string[],
  sampleRows: string[][],
  columnStats?: ReturnType<typeof summarizeColumns>
) {
  const headerList = headers.map((h, i) => `[${i}] ${h || '(blank)'}`).join('\n');
  const sampleBlock = sampleRows
    .map((row, r) => `Row ${r + 1}:\n` + row.map((v, i) => `  [${i}] ${cleanHeader(v).slice(0, 80)}`).join('\n'))
    .join('\n\n');
  const statsBlock = (columnStats ?? [])
    .map(s => {
      const values = s.distinctCount > s.distinct.length
        ? `${s.distinct.join(', ')}, … (${s.distinctCount} distinct)`
        : s.distinct.join(', ') || '(always empty)';
      return `[${s.index}] ${headers[s.index] || '(blank)'} — ${s.filled}/${s.total} rows filled: ${values}`;
    })
    .join('\n');

  const systemPrompt = `You map columns of an event attendee / registration CSV to a fixed schema. The format is never consistent: column order changes, headers may be blank or verbose, and the attendance signal varies between exports.

You are given the header row (each column prefixed with its 0-based index), a few sample data rows, and a per-column census of the distinct values across the WHOLE file. Decide which column index corresponds to each target field. Use indices, not names.

The sample rows are only the first few rows of the file and are often unrepresentative — a check-in column is frequently blank in them because no-shows sort first. Trust the column census over the sample rows when they disagree.

Target fields:
- nameCol: a single full-name column (e.g. "Full Name", "Name"). null if the file only has separate first/last columns.
- firstNameCol / lastNameCol: separate name parts, if present. null otherwise.
- emailCol: the attendee's email address.
- companyCol: employer / organization (e.g. "Company", "Custom: Company"). null if absent.
- jobTitleCol: role / title (e.g. "Job Title", "Custom: Job Title"). null if absent.
- attendanceCol: the column that indicates whether the person ACTUALLY ATTENDED / checked in. This is usually a boolean-like column ("Checked In" with TRUE/FALSE, "Present", "Attended", "Checked-in" Yes/No).
  A partially-filled column is the normal shape of this signal: a value means attended, blank means did not. It counts even when it is blank in every sample row, and even when the values are in another language ("si", "sí", "presente", "oui"). List every casing/spacing variant the census shows.
- attendedValues: the exact values in attendanceCol that mean the person attended (e.g. ["TRUE"], ["Yes"], ["Checked In"]). Match the casing seen in the data, and include each variant present in the census ("si", "SI", "Si").
- hasAttendanceSignal: true if attendanceCol is a genuine check-in / attendance indicator. false if the file only contains registrations with no way to tell who showed up.

Duplicated headers: some exports repeat a column (two identical "Attended" columns). Pick whichever copy the census shows as populated; if both are, either is fine.

CRITICAL distinction: an RSVP / registration status column (values like "Attending", "Declined", "Registered", "Invited") is NOT an attendance signal — it only records intent to come. Do NOT use it as attendanceCol. Only a real check-in / present / attended column counts. If the only status-like column is an RSVP status, set attendanceCol=null, attendedValues=[], hasAttendanceSignal=false.

valid: set false ONLY when there is no usable identity at all (no name column AND no email column). Everything else is valid; note concerns in "reason".

Return ONLY valid JSON, no prose, no code fences, matching exactly:
{
  "valid": true,
  "reason": "",
  "nameCol": null,
  "firstNameCol": null,
  "lastNameCol": null,
  "emailCol": null,
  "companyCol": null,
  "jobTitleCol": null,
  "attendanceCol": null,
  "attendedValues": [],
  "hasAttendanceSignal": false
}`;

  const userMessage = `Headers:\n${headerList}\n\nColumn census (whole file):\n${statsBlock || '(unavailable)'}\n\nSample rows (first few only — may not be representative):\n${sampleBlock}\n\nReturn the JSON mapping.`;

  return { systemPrompt, userMessage };
}

// Parses + sanity-checks the model's JSON response into a ColumnMapping.
export function parseMappingResponse(text: string, headerCount: number): ColumnMapping {
  let jsonText = text.trim();
  if (jsonText.startsWith('```')) {
    jsonText = jsonText.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  }
  const raw = JSON.parse(jsonText) as Partial<ColumnMapping>;

  // Clamp any column index that is out of range to null so a hallucinated index
  // can never read past the row.
  const idx = (v: unknown): number | null =>
    typeof v === 'number' && v >= 0 && v < headerCount ? v : null;

  return {
    valid: raw.valid !== false,
    reason: typeof raw.reason === 'string' ? raw.reason : '',
    nameCol: idx(raw.nameCol),
    firstNameCol: idx(raw.firstNameCol),
    lastNameCol: idx(raw.lastNameCol),
    emailCol: idx(raw.emailCol),
    companyCol: idx(raw.companyCol),
    jobTitleCol: idx(raw.jobTitleCol),
    attendanceCol: idx(raw.attendanceCol),
    attendedValues: Array.isArray(raw.attendedValues) ? raw.attendedValues.map(String) : [],
    hasAttendanceSignal: raw.hasAttendanceSignal === true && idx(raw.attendanceCol) !== null,
  };
}
