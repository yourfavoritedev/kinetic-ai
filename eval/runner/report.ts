import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

export type InvariantResult = {
  name: string;
  pass: boolean;
  message?: string;
};

export type RangeResult = {
  field: string;
  agent_value: number;
  min: number;
  max: number;
  pass: boolean;
};

export type RecordResult = {
  id: string;
  split: 'train' | 'test' | 'regression';
  pass: boolean;
  skipped: boolean;
  skip_reason?: string;
  invariant_results: InvariantResult[];
  range_results: RangeResult[];
  judge_result?: { pass: boolean; score: number; reasoning: string };
  error?: string;
  duration_ms: number;
};

export type RunReport = {
  run_id: string;
  timestamp: string;
  dataset_version: 'v1';
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  pass_rate: number;
  pass_rate_threshold: number;
  regression_gate_met: boolean;
  overall_health: 'healthy' | 'degraded' | 'failed';
  records: RecordResult[];
};

export function buildRunReport(
  records: RecordResult[],
  passRateThreshold: number,
): RunReport {
  const run_id = `run-${Date.now()}`;
  const timestamp = new Date().toISOString();
  const evaluated = records.filter(r => !r.skipped);
  const passed = evaluated.filter(r => r.pass).length;
  const failed = evaluated.filter(r => !r.pass).length;
  const skipped = records.filter(r => r.skipped).length;
  const pass_rate = evaluated.length > 0 ? passed / evaluated.length : 0;

  const regression_records = records.filter(r => r.split === 'regression' && !r.skipped);
  const regression_gate_met = regression_records.every(r => r.pass);

  const overall_health: RunReport['overall_health'] =
    !regression_gate_met ? 'failed'
    : pass_rate >= passRateThreshold ? 'healthy'
    : 'degraded';

  return {
    run_id,
    timestamp,
    dataset_version: 'v1',
    total: records.length,
    passed,
    failed,
    skipped,
    pass_rate,
    pass_rate_threshold: passRateThreshold,
    regression_gate_met,
    overall_health,
    records,
  };
}

export function writeReport(report: RunReport): string {
  const dir = resolve('eval/results');
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, `${report.run_id}.json`);
  writeFileSync(path, JSON.stringify(report, null, 2), 'utf-8');
  return path;
}
