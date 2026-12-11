// The CSV encoder, the number form, the file name and the format parameter of
// the export, as pure functions (docs/design/trajectory-export.md > Test
// seams: CSV encoder and file name). Numbers are compared exactly: the CSV
// must read back to the same doubles (tolerance 0).
import { describe, expect, it } from 'vitest';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Sample_Phase, TrajectoryComputed_EndReason } from '@albertoriorda95/trajectory-proto';
import { InvalidHistoryRequest } from '../src/domain/history.ts';
import {
  CSV_HEADER,
  csvNumber,
  encodeCsv,
  exportFileName,
  parseExportFormat,
} from '../src/domain/trajectory-export.ts';
import { trajectoryComputed } from './fakes.ts';

const PARAMETER_NAMES = [
  'launch_id',
  'accepted_at',
  'computed_at',
  'mass_kg',
  'position_x_m',
  'position_y_m',
  'position_z_m',
  'azimuth_deg',
  'elevation_deg',
  'force_n',
  'burn_duration_s',
  'propagation_time_s',
  'sample_step_s',
  'gravity_mps2',
  'config_version',
  'end_reason',
  'flight_time_s',
  'max_height_m',
  'range_m',
  'sample_count',
];

describe('csvNumber', () => {
  it.each([0.1, 1e-7, -1e-7, 1 / 3, 123456789.12345679, -0, 0, 5e-324, 1.7976931348623157e308])(
    'writes %s in a form that reads back to the same double',
    (value) => {
      expect(Object.is(Number(csvNumber(value)), value)).toBe(true);
    },
  );

  it('uses the String(number) form, and -0 for negative zero', () => {
    expect(csvNumber(0.1)).toBe('0.1');
    expect(csvNumber(1e-7)).toBe('1e-7');
    expect(csvNumber(-0)).toBe('-0');
    expect(csvNumber(42)).toBe('42');
  });
});

describe('encodeCsv', () => {
  it('writes one-sample trajectories as the parameter lines, the header and one row', () => {
    const t = trajectoryComputed(1, 1);
    const csv = encodeCsv(t);
    expect(csv.endsWith('\r\n')).toBe(true);
    const lines = csv.slice(0, -2).split('\r\n');
    expect(lines).toHaveLength(22);
    expect(lines.slice(0, 20).map((l) => /^# ([a-z0-9_]+)=/.exec(l)?.[1])).toEqual(PARAMETER_NAMES);
    expect(lines[20]).toBe(CSV_HEADER);
    expect(lines[21]).toBe('0,0,0,0,0,1,1,1,burn');
    expect(csv).not.toMatch(/[^\r]\n/);
    expect(csv.charCodeAt(0)).toBe('#'.charCodeAt(0));
  });

  it('writes the parameters of the contract, in its order', () => {
    const t = trajectoryComputed(2, 3, {
      acceptedAt: timestampFromDate(new Date(Date.UTC(2026, 11, 1, 23, 30, 0, 654))),
      endReason: TrajectoryComputed_EndReason.TIME_LIMIT,
    });
    t.config!.configVersion = 18446744073709551615n;
    t.request!.position = { $typeName: 'trajectory.v1.Position', xM: -0, yM: 1e-7, zM: 0.1 };
    const lines = encodeCsv(t).split('\r\n').slice(0, 20);
    expect(lines).toEqual([
      `# launch_id=${t.launchId}`,
      '# accepted_at=2026-12-01T23:30:00.654Z',
      '# computed_at=2026-11-28T10:00:00.456Z',
      '# mass_kg=1',
      '# position_x_m=-0',
      '# position_y_m=1e-7',
      '# position_z_m=0.1',
      '# azimuth_deg=45',
      '# elevation_deg=60',
      '# force_n=100',
      '# burn_duration_s=0.5',
      '# propagation_time_s=60',
      '# sample_step_s=0.01',
      '# gravity_mps2=9.81',
      '# config_version=18446744073709551615',
      '# end_reason=END_REASON_TIME_LIMIT',
      '# flight_time_s=0.02',
      '# max_height_m=12',
      '# range_m=20',
      '# sample_count=3',
    ]);
  });

  it('writes every sample in seq order, with phase names, reading back to the same doubles', () => {
    const t = trajectoryComputed(3, 4);
    t.samples[1]!.xM = 0.1 + 0.2;
    t.samples[2]!.vzMps = -0;
    t.samples[3]!.yM = -1e-7;
    const expected = t.samples.map((s) => [s.seq, s.tS, s.xM, s.yM, s.zM, s.vxMps, s.vyMps, s.vzMps]);
    t.samples.reverse();

    const lines = encodeCsv(t).slice(0, -2).split('\r\n');
    const rows = lines.slice(21).map((line) => line.split(','));
    expect(rows.map((r) => r[8])).toEqual(['burn', 'ballistic', 'ballistic', 'ballistic']);
    const numbers = rows.map((r) => r.slice(0, 8).map(Number));
    numbers.forEach((row, i) => row.forEach((value, j) => expect(Object.is(value, expected[i]![j])).toBe(true)));
  });

  it('refuses a sample without a phase (never stored)', () => {
    const t = trajectoryComputed(4, 1);
    t.samples[0]!.phase = Sample_Phase.UNSPECIFIED;
    expect(() => encodeCsv(t)).toThrow(/phase/);
  });
});

describe('exportFileName', () => {
  it('names the file after the lowercase launch_id and the UTC date of accepted_at', () => {
    const t = trajectoryComputed(0xabc);
    t.launchId = t.launchId.toUpperCase();
    t.acceptedAt = timestampFromDate(new Date('2026-12-01T23:30:00Z'));
    expect(exportFileName(t, 'csv')).toBe('trajectory-00000000-0000-4000-8000-000000000abc-20261201.csv');
    expect(exportFileName(t, 'json')).toBe('trajectory-00000000-0000-4000-8000-000000000abc-20261201.json');
  });

  it.each([
    ['2026-12-02T00:30:00+01:00', '20261201'],
    ['2026-12-01T23:59:59.999Z', '20261201'],
    ['2026-12-02T00:00:00Z', '20261202'],
  ])('dates a launch received at %s as %s (UTC)', (receivedAt, day) => {
    const t = trajectoryComputed(1, 1, { acceptedAt: timestampFromDate(new Date(receivedAt)) });
    expect(exportFileName(t, 'csv')).toBe(`trajectory-${t.launchId}-${day}.csv`);
  });
});

describe('parseExportFormat', () => {
  it.each(['csv', 'json'])('accepts %s', (format) => {
    expect(parseExportFormat(format)).toBe(format);
  });

  it.each([undefined, '', 'xml', 'CSV', ['csv', 'json']])('rejects %j', (format) => {
    expect(() => parseExportFormat(format)).toThrow(InvalidHistoryRequest);
  });
});
