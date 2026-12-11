// The export of a stored trajectory (docs/design/trajectory-export.md > Data
// and API): the format query parameter, the file name and the CSV encoding.
// Pure functions: the route reads the trajectory through the history use case
// and the JSON is the body of `GET /api/launches/{id}/trajectory`.
import { create, enumToJson, toJson } from '@bufbuild/protobuf';
import { TimestampSchema, timestampDate, type Timestamp } from '@bufbuild/protobuf/wkt';
import {
  LaunchRequestSchema,
  PositionSchema,
  PropagationConfigSchema,
  Sample_Phase,
  TrajectoryComputed_EndReasonSchema,
  type TrajectoryComputed,
} from '@albertoriorda95/trajectory-proto';
import { InvalidHistoryRequest } from './history.ts';

export type ExportFormat = 'csv' | 'json';

export const CSV_HEADER = 'seq,t_s,x_m,y_m,z_m,vx_mps,vy_mps,vz_mps,phase';
const CRLF = '\r\n';

/** The format query parameter: `csv` or `json`; throws InvalidHistoryRequest otherwise (missing, repeated, other). */
export function parseExportFormat(raw: unknown): ExportFormat {
  if (raw === 'csv' || raw === 'json') return raw;
  throw new InvalidHistoryRequest('format must be csv or json');
}

/** `trajectory-<launch_id>-<YYYYMMDD>.<ext>`: launch_id lowercase, the UTC date of accepted_at (the stored received_at). */
export function exportFileName(trajectory: TrajectoryComputed, format: ExportFormat): string {
  const acceptedAt = trajectory.acceptedAt ?? create(TimestampSchema);
  const day = timestampDate(acceptedAt).toISOString().slice(0, 10).replaceAll('-', '');
  return `trajectory-${trajectory.launchId.toLowerCase()}-${day}.${format}`;
}

/**
 * A double in the shortest form that reads back to the same double
 * (`String(number)`); negative zero is written `-0`, which `String` would
 * lose.
 */
export function csvNumber(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value);
}

function rfc3339(timestamp: Timestamp | undefined): string {
  return toJson(TimestampSchema, timestamp ?? create(TimestampSchema)) as string;
}

function phaseName(phase: Sample_Phase): string {
  switch (phase) {
    case Sample_Phase.BURN:
      return 'burn';
    case Sample_Phase.BALLISTIC:
      return 'ballistic';
    default:
      throw new Error(`a stored sample has no phase (${phase})`);
  }
}

/**
 * The CSV of a stored trajectory: the 20 `# <name>=<value>` parameter lines
 * in the contract's order, the header row, then one row per sample in `seq`
 * order; CRLF after every line, `,` separator, nothing quoted.
 */
export function encodeCsv(trajectory: TrajectoryComputed): string {
  const request = trajectory.request ?? create(LaunchRequestSchema);
  const position = request.position ?? create(PositionSchema);
  const config = trajectory.config ?? create(PropagationConfigSchema);
  const parameters: [string, string][] = [
    ['launch_id', trajectory.launchId],
    ['accepted_at', rfc3339(trajectory.acceptedAt)],
    ['computed_at', rfc3339(trajectory.computedAt)],
    ['mass_kg', csvNumber(request.massKg)],
    ['position_x_m', csvNumber(position.xM)],
    ['position_y_m', csvNumber(position.yM)],
    ['position_z_m', csvNumber(position.zM)],
    ['azimuth_deg', csvNumber(request.azimuthDeg)],
    ['elevation_deg', csvNumber(request.elevationDeg)],
    ['force_n', csvNumber(request.forceN)],
    ['burn_duration_s', csvNumber(request.burnDurationS)],
    ['propagation_time_s', csvNumber(config.propagationTimeS)],
    ['sample_step_s', csvNumber(config.sampleStepS)],
    ['gravity_mps2', csvNumber(config.gravityMps2)],
    ['config_version', config.configVersion.toString()],
    ['end_reason', enumToJson(TrajectoryComputed_EndReasonSchema, trajectory.endReason) as string],
    ['flight_time_s', csvNumber(trajectory.flightTimeS)],
    ['max_height_m', csvNumber(trajectory.maxHeightM)],
    ['range_m', csvNumber(trajectory.rangeM)],
    ['sample_count', String(trajectory.samples.length)],
  ];
  // PERF: about 12 MB at the contract's cap of 100000 samples, built in memory.
  const samples = [...trajectory.samples].sort((a, b) => a.seq - b.seq);
  const lines = [
    ...parameters.map(([name, value]) => `# ${name}=${value}`),
    CSV_HEADER,
    ...samples.map((s) =>
      [
        String(s.seq),
        csvNumber(s.tS),
        csvNumber(s.xM),
        csvNumber(s.yM),
        csvNumber(s.zM),
        csvNumber(s.vxMps),
        csvNumber(s.vyMps),
        csvNumber(s.vzMps),
        phaseName(s.phase),
      ].join(','),
    ),
  ];
  return lines.join(CRLF) + CRLF;
}
