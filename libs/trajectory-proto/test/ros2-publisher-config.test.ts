// The ros2-publisher config payload (version 0.3.0): a ConfigSet and a
// ConfigApplied with a `ros2_publisher` payload survive the binary and the JSON
// encodings unchanged, on the field numbers of proto/README.md > Config
// payloads; an unset domain_id (no ROS2 network) stays distinct from 0.
import { describe, expect, it } from 'vitest';
import { create, equals, fromBinary, fromJson, toBinary, toJson } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import {
  ConfigAppliedSchema,
  ConfigSetSchema,
  Ros2PublisherConfigSchema,
} from '@albertoriorda95/trajectory-proto';

describe('trajectory.v1.Ros2PublisherConfig', () => {
  it('has the full Protobuf name and the field numbers of the contract', () => {
    expect(Ros2PublisherConfigSchema.typeName).toBe('trajectory.v1.Ros2PublisherConfig');
    expect(Ros2PublisherConfigSchema.field.domainId.number).toBe(1);
    expect(Ros2PublisherConfigSchema.field.staticPeers.number).toBe(2);
    expect(Ros2PublisherConfigSchema.field.trajectoryTopic.number).toBe(3);
    expect(ConfigSetSchema.field.ros2Publisher.number).toBe(5);
    expect(ConfigAppliedSchema.field.ros2Publisher.number).toBe(9);
  });

  it('round-trips a ConfigSet with a ros2_publisher payload', () => {
    const set = create(ConfigSetSchema, {
      service: 'ros2-publisher',
      configVersion: 7n,
      payload: {
        case: 'ros2Publisher',
        value: {
          domainId: 42,
          staticPeers: ['ros2-viewer', '10.0.0.12'],
          trajectoryTopic: '/demo/trajectory',
        },
      },
    });

    const decoded = fromBinary(ConfigSetSchema, toBinary(ConfigSetSchema, set));

    expect(equals(ConfigSetSchema, decoded, set)).toBe(true);
    expect(decoded.payload.case).toBe('ros2Publisher');
    if (decoded.payload.case !== 'ros2Publisher') return;
    expect(decoded.payload.value.domainId).toBe(42);
    expect(decoded.payload.value.staticPeers).toEqual(['ros2-viewer', '10.0.0.12']);
    expect(decoded.payload.value.trajectoryTopic).toBe('/demo/trajectory');

    const fromJsonSet = fromJson(ConfigSetSchema, toJson(ConfigSetSchema, set));
    expect(equals(ConfigSetSchema, fromJsonSet, set)).toBe(true);
  });

  it('keeps domain_id 0 distinct from an unset domain_id (no ROS2 network)', () => {
    const roundTrip = (domainId: number | undefined) =>
      fromBinary(
        Ros2PublisherConfigSchema,
        toBinary(
          Ros2PublisherConfigSchema,
          create(Ros2PublisherConfigSchema, { domainId, trajectoryTopic: '/trajectory' }),
        ),
      );

    expect(roundTrip(0).domainId).toBe(0);
    expect(roundTrip(undefined).domainId).toBeUndefined();
    expect(roundTrip(undefined).staticPeers).toEqual([]);
  });

  it('round-trips a ConfigApplied with a ros2_publisher payload', () => {
    const applied = create(ConfigAppliedSchema, {
      service: 'ros2-publisher',
      instance: 'ros2-publisher-0',
      configVersion: 7n,
      ok: true,
      appliedAt: timestampFromDate(new Date('2026-11-28T10:00:00.123Z')),
      payload: { case: 'ros2Publisher', value: { trajectoryTopic: '/trajectory' } },
    });

    const decoded = fromBinary(ConfigAppliedSchema, toBinary(ConfigAppliedSchema, applied));

    expect(equals(ConfigAppliedSchema, decoded, applied)).toBe(true);
    expect(decoded.payload.case).toBe('ros2Publisher');
    if (decoded.payload.case !== 'ros2Publisher') return;
    expect(decoded.payload.value.domainId).toBeUndefined();

    const fromJsonApplied = fromJson(ConfigAppliedSchema, toJson(ConfigAppliedSchema, applied));
    expect(equals(ConfigAppliedSchema, fromJsonApplied, applied)).toBe(true);
  });
});
