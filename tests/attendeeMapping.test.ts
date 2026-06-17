import { describe, it, expect } from 'vitest';
import {
  parseCsvRecords,
  cleanHeader,
  applyMapping,
  describeMapping,
  parseMappingResponse,
  ColumnMapping,
} from '../src/lib/attendee-mapping';

// A header cell with embedded newlines inside quotes (the real Manulife/Splash
// export does this), followed by two simple data rows.
const CSV_WITH_MULTILINE_HEADER =
  'Checked In,,First Name,Last Name,Email,"Custom: Question\n' +
  'with a line break\n' +
  'and another",Custom: Company,Custom: Job Title,Status\n' +
  'TRUE,note,Ada,Lovelace,ada@example.com,whatever,Acme,Engineer,Attending\n' +
  'FALSE,,Alan,Turing,alan@example.com,,Bletchley,Mathematician,Attending\n';

const MANULIFE_MAPPING: ColumnMapping = {
  valid: true,
  reason: '',
  nameCol: null,
  firstNameCol: 2,
  lastNameCol: 3,
  emailCol: 4,
  companyCol: 6,
  jobTitleCol: 7,
  attendanceCol: 0,
  attendedValues: ['TRUE'],
  hasAttendanceSignal: true,
};

describe('parseCsvRecords', () => {
  it('keeps a quoted multi-line header as a single record', () => {
    const records = parseCsvRecords(CSV_WITH_MULTILINE_HEADER);
    expect(records).toHaveLength(3); // header + 2 data rows
    expect(records[0]).toHaveLength(9);
    expect(cleanHeader(records[0][5])).toBe('Custom: Question with a line break and another');
  });

  it('preserves empty fields and headerless columns', () => {
    const records = parseCsvRecords(CSV_WITH_MULTILINE_HEADER);
    expect(records[0][1]).toBe(''); // unlabelled notes column
    expect(records[2][1]).toBe(''); // Alan has no note
  });
});

describe('applyMapping', () => {
  it('imports only checked-in rows and skips no-shows', () => {
    const records = parseCsvRecords(CSV_WITH_MULTILINE_HEADER);
    const result = applyMapping(records, MANULIFE_MAPPING);

    expect(result.totalDataRows).toBe(2);
    expect(result.skippedNoShow).toBe(1); // Alan (FALSE) is skipped
    expect(result.attendees).toHaveLength(1);
    expect(result.attendees[0]).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      company: 'Acme',
      jobTitle: 'Engineer',
    });
  });

  it('imports every row when there is no attendance signal', () => {
    const records = parseCsvRecords(CSV_WITH_MULTILINE_HEADER);
    const result = applyMapping(records, {
      ...MANULIFE_MAPPING,
      attendanceCol: null,
      attendedValues: [],
      hasAttendanceSignal: false,
    });

    expect(result.skippedNoShow).toBe(0);
    expect(result.attendees).toHaveLength(2);
  });

  it('does not count blank spacer rows as registrants', () => {
    const csv = CSV_WITH_MULTILINE_HEADER + ',,,,,,,,\n';
    const records = parseCsvRecords(csv);
    const result = applyMapping(records, MANULIFE_MAPPING);
    expect(result.totalDataRows).toBe(2);
  });
});

describe('describeMapping', () => {
  it('renders first+last and attendance values for the preview', () => {
    const records = parseCsvRecords(CSV_WITH_MULTILINE_HEADER);
    const headers = records[0].map(cleanHeader);
    const d = describeMapping(headers, MANULIFE_MAPPING);
    expect(d.name).toBe('First Name + Last Name');
    expect(d.email).toBe('Email');
    expect(d.attendance).toBe('Checked In (attended = TRUE)');
  });
});

describe('parseMappingResponse', () => {
  it('strips code fences and clamps out-of-range indices to null', () => {
    const raw = '```json\n' + JSON.stringify({
      valid: true,
      reason: 'ok',
      nameCol: null,
      firstNameCol: 2,
      lastNameCol: 3,
      emailCol: 99, // out of range
      companyCol: 6,
      jobTitleCol: 7,
      attendanceCol: 0,
      attendedValues: ['TRUE'],
      hasAttendanceSignal: true,
    }) + '\n```';
    const m = parseMappingResponse(raw, 9);
    expect(m.firstNameCol).toBe(2);
    expect(m.emailCol).toBeNull(); // clamped
    expect(m.attendedValues).toEqual(['TRUE']);
  });

  it('disables the attendance signal when the column is invalid', () => {
    const m = parseMappingResponse(JSON.stringify({
      hasAttendanceSignal: true,
      attendanceCol: 50,
    }), 9);
    expect(m.hasAttendanceSignal).toBe(false);
  });
});
