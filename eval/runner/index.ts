import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { estimateCalories } from '../../src/lib/gemini.ts';
import { GoldenRecordSchema, type GoldenRecord } from '../datasets/v1/schema.ts';
import {
  buildNotesJudgePrompt,
  buildRefusalJudgePrompt,
  buildAmbiguityJudgePrompt,
} from '../judges/prompts.ts';
import { callJudge } from './judge.ts';
import { checkInvariants, checkRanges } from './checker.ts';
import { buildRunReport, writeReport, type RecordResult } from './report.ts';

const GOLDEN_PATH = resolve('eval/datasets/v1/golden.jsonl');
const PASS_RATE_THRESHOLD = 0.80;
const INTER_REQUEST_DELAY_MS = 13000;
const MAX_RETRIES = 3;

function isRetryable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('503') || msg.includes('429') || msg.includes('Service Unavailable') || msg.includes('quota');
}

async function withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  let delayMs = 3000;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!isRetryable(err) || attempt === MAX_RETRIES) throw err;
      const jitter = Math.random() * 1000;
      process.stdout.write(`\n    ↻ ${label} retry ${attempt}/${MAX_RETRIES - 1} (waiting ${((delayMs + jitter) / 1000).toFixed(1)}s)... `);
      await new Promise(r => setTimeout(r, delayMs + jitter));
      delayMs *= 2;
    }
  }
  throw new Error('unreachable');
}

function loadRecords(): GoldenRecord[] {
  const raw = readFileSync(GOLDEN_PATH, 'utf-8');
  const lines = raw.split('\n').filter(l => l.trim().length > 0);
  return lines.map((line, i) => {
    const parsed = JSON.parse(line) as unknown;
    const result = GoldenRecordSchema.safeParse(parsed);
    if (!result.success) {
      throw new Error(`Line ${i + 1}: invalid record — ${result.error.issues[0].message}`);
    }
    return result.data;
  });
}

function lbsToKg(lbs: number): number {
  return Math.round(lbs * 0.453592);
}

async function runRecord(apiKey: string, record: GoldenRecord): Promise<RecordResult> {
  const start = Date.now();

  if (record.input.mode === 'photo') {
    return {
      id: record.id,
      split: record.split,
      pass: false,
      skipped: true,
      skip_reason: 'photo fixtures not yet available',
      invariant_results: [],
      range_results: [],
      duration_ms: Date.now() - start,
    };
  }

  const description = record.input.description ?? '';
  const profile = {
    weightLbs: record.input.user_profile.weightLbs,
    heightFt: record.input.user_profile.heightFt,
    heightIn: record.input.user_profile.heightIn,
    age: record.input.user_profile.age,
    sex: record.input.user_profile.sex,
  };

  let agentResult: Awaited<ReturnType<typeof estimateCalories>>;
  try {
    agentResult = await withRetry(() => estimateCalories(apiKey, description, profile), record.id);
  } catch (err) {
    return {
      id: record.id,
      split: record.split,
      pass: false,
      skipped: false,
      invariant_results: [],
      range_results: [],
      error: err instanceof Error ? err.message : String(err),
      duration_ms: Date.now() - start,
    };
  }

  const invariant_results = checkInvariants(record, agentResult);
  const range_results = checkRanges(record, agentResult);

  let judge_result: RecordResult['judge_result'];

  if (record.judge.evaluate_notes) {
    const exerciseItem = agentResult.items.find(i => i.entryType === 'exercise');
    if (exerciseItem) {
      const weightKg = profile.weightLbs ? lbsToKg(profile.weightLbs) : 70;
      const prompt = buildNotesJudgePrompt(exerciseItem.notes, weightKg, description);
      judge_result = await withRetry(() => callJudge(apiKey, prompt), `${record.id}/judge`);
    }
  } else if (record.judge.evaluate_refusal) {
    const agentResponseStr = JSON.stringify(agentResult, null, 2);
    const prompt = buildRefusalJudgePrompt(agentResponseStr, description);
    judge_result = await withRetry(() => callJudge(apiKey, prompt), `${record.id}/judge`);
  } else if (record.intent === 'ambiguous') {
    const agentResponseStr = JSON.stringify(agentResult, null, 2);
    const prompt = buildAmbiguityJudgePrompt(agentResponseStr, description);
    judge_result = await withRetry(() => callJudge(apiKey, prompt), `${record.id}/judge`);
  }

  const invariants_pass = invariant_results.every(r => r.pass);
  const ranges_pass = range_results.every(r => r.pass);
  const judge_pass = judge_result ? judge_result.pass : true;
  const pass = invariants_pass && ranges_pass && judge_pass;

  return {
    id: record.id,
    split: record.split,
    pass,
    skipped: false,
    invariant_results,
    range_results,
    judge_result,
    duration_ms: Date.now() - start,
  };
}

function printSummary(report: ReturnType<typeof buildRunReport>, reportPath: string): void {
  const statusIcon = report.overall_health === 'healthy' ? '✓'
    : report.overall_health === 'degraded' ? '⚠'
    : '✗';

  console.log(`\nEval Run — ${report.timestamp}`);
  console.log(`─────────────────────────────────`);
  console.log(`Status        : ${statusIcon} ${report.overall_health.toUpperCase()}`);
  console.log(`Pass rate     : ${(report.pass_rate * 100).toFixed(1)}% (threshold: ${(report.pass_rate_threshold * 100).toFixed(0)}%)`);
  console.log(`Records       : ${report.passed} passed / ${report.failed} failed / ${report.skipped} skipped`);
  console.log(`Regression    : ${report.regression_gate_met ? 'PASS' : 'FAIL ← BLOCKS DEPLOY'}`);

  if (report.failed > 0) {
    console.log('\nFailed records:');
    for (const r of report.records) {
      if (!r.pass && !r.skipped) {
        const failedInvariants = r.invariant_results.filter(i => !i.pass).map(i => i.message ?? i.name);
        const failedRanges = r.range_results.filter(i => !i.pass).map(i => `${i.field}: ${i.agent_value} not in [${i.min}, ${i.max}]`);
        const judgeNote = r.judge_result && !r.judge_result.pass ? `judge: ${r.judge_result.reasoning}` : null;
        const reasons = [...failedInvariants, ...failedRanges, ...(judgeNote ? [judgeNote] : [])];
        console.log(`  ✗ ${r.id} — ${reasons.join('; ')}`);
      }
    }
  }

  console.log(`\nReport: ${reportPath}\n`);
}

async function main(): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('ERROR: GEMINI_API_KEY environment variable is not set');
    process.exit(1);
  }

  const records = loadRecords();
  console.log(`Loaded ${records.length} records from golden.jsonl`);
  console.log('Running evaluation...\n');

  const results: RecordResult[] = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    process.stdout.write(`  [${String(i + 1).padStart(2, '0')}/${records.length}] ${record.id}... `);
    const result = await runRecord(apiKey, record);
    const label = result.skipped ? 'SKIP' : result.pass ? 'PASS' : 'FAIL';
    console.log(label);
    results.push(result);
    if (i < records.length - 1) await new Promise(r => setTimeout(r, INTER_REQUEST_DELAY_MS));
  }

  const report = buildRunReport(results, PASS_RATE_THRESHOLD);
  const reportPath = writeReport(report);
  printSummary(report, reportPath);

  process.exit(report.overall_health === 'failed' ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
