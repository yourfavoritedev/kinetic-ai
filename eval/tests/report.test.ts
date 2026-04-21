import { describe, it, expect } from 'vitest';
import { buildRunReport, type RecordResult } from '../runner/report.ts';

function makeRecord(overrides: Partial<RecordResult> = {}): RecordResult {
  return {
    id: 'test-001',
    split: 'train',
    pass: true,
    skipped: false,
    invariant_results: [],
    range_results: [],
    duration_ms: 100,
    ...overrides,
  };
}

describe('buildRunReport', () => {
  it('marks healthy when pass_rate >= threshold and regression passes', () => {
    const records = [makeRecord(), makeRecord({ id: 'test-002' })];
    const report = buildRunReport(records, 0.80);
    expect(report.overall_health).toBe('healthy');
    expect(report.pass_rate).toBe(1.0);
    expect(report.passed).toBe(2);
    expect(report.regression_gate_met).toBe(true);
  });

  it('marks degraded when pass_rate < threshold but no regression failures', () => {
    const records = [
      makeRecord({ pass: false }),
      makeRecord({ id: 'test-002', pass: false }),
      makeRecord({ id: 'test-003', pass: true }),
      makeRecord({ id: 'test-004', pass: true }),
      makeRecord({ id: 'test-005', pass: true }),
    ];
    const report = buildRunReport(records, 0.80);
    expect(report.overall_health).toBe('degraded');
    expect(report.pass_rate).toBeCloseTo(0.6);
  });

  it('marks failed when any regression record fails even if pass_rate is above threshold', () => {
    const records = [
      makeRecord({ id: 'reg-001', split: 'regression', pass: false }),
      makeRecord({ id: 'test-002', pass: true }),
      makeRecord({ id: 'test-003', pass: true }),
      makeRecord({ id: 'test-004', pass: true }),
      makeRecord({ id: 'test-005', pass: true }),
    ];
    const report = buildRunReport(records, 0.80);
    expect(report.overall_health).toBe('failed');
    expect(report.regression_gate_met).toBe(false);
    expect(report.pass_rate).toBeGreaterThanOrEqual(0.80);
  });

  it('excludes skipped records from pass_rate', () => {
    const records = [
      makeRecord({ pass: true }),
      makeRecord({ id: 'test-002', skipped: true }),
    ];
    const report = buildRunReport(records, 0.80);
    expect(report.pass_rate).toBe(1.0);
    expect(report.skipped).toBe(1);
    expect(report.total).toBe(2);
  });

  it('sets pass_rate to 0 when all records are skipped', () => {
    const records = [makeRecord({ skipped: true })];
    const report = buildRunReport(records, 0.80);
    expect(report.pass_rate).toBe(0);
  });
});
