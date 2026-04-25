# Eval Harness Runner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a TypeScript harness that calls `estimateCalories` for each golden record, checks invariants + ranges, invokes the Gemini 2.5 Pro judge, and writes a JSON results report — then wire it as `npm run eval:run`.

**Architecture:** A five-file runner under `eval/runner/` with clear separation of concerns: result types live in `report.ts`, pure invariant/range checks in `checker.ts`, the judge API call in `judge.ts`, and the orchestrator in `index.ts`. Tests live in `eval/tests/` and run via vitest isolated from the app test suite.

**Tech Stack:** TypeScript, tsx (existing), @google/generative-ai (existing), zod (existing), vitest (new devDependency)

---

## File Structure

| File | Responsibility |
|------|---------------|
| `eval/runner/report.ts` | Result types (`RecordResult`, `RunReport`) + `buildRunReport()` + `writeReport()` |
| `eval/runner/checker.ts` | Pure functions: `checkInvariants()`, `checkRanges()` |
| `eval/runner/judge.ts` | Calls Gemini 2.5 Pro with a prompt string, returns `JudgeResult` |
| `eval/runner/index.ts` | Orchestrator: loads records, calls agent, checker, judge, report writer, prints summary |
| `eval/tests/report.test.ts` | Unit tests for `buildRunReport()` |
| `eval/tests/checker.test.ts` | Unit tests for `checkInvariants()` and `checkRanges()` |
| `eval/tests/judge.test.ts` | Unit tests for `callJudge()` (mocked Gemini API) |
| `vitest.config.ts` | Root vitest config, includes only `eval/tests/**` |
| `package.json` | Add vitest devDependency, `test:eval` script, `eval:run` script |

---

## Task 1: Vitest setup + result types in report.ts

**Files:**
- Create: `eval/runner/report.ts`
- Create: `eval/tests/report.test.ts`
- Create: `vitest.config.ts`
- Modify: `package.json`

- [ ] **Step 1: Install vitest**

```bash
npm install --save-dev vitest
```

Expected: vitest appears in `package.json` devDependencies.

- [ ] **Step 2: Write the failing test**

Create `eval/tests/report.test.ts`:

```ts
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

  it('marks failed when any regression record fails', () => {
    const records = [
      makeRecord({ id: 'reg-001', split: 'regression', pass: false }),
      makeRecord({ id: 'test-002', pass: true }),
    ];
    const report = buildRunReport(records, 0.80);
    expect(report.overall_health).toBe('failed');
    expect(report.regression_gate_met).toBe(false);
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
```

- [ ] **Step 3: Run test to verify it fails**

```bash
npx vitest run eval/tests/report.test.ts
```

Expected: FAIL — "Cannot find module '../runner/report.ts'"

- [ ] **Step 4: Create vitest.config.ts at project root**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['eval/tests/**/*.test.ts'],
  },
});
```

- [ ] **Step 5: Create eval/runner/report.ts**

```ts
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
```

- [ ] **Step 6: Run test to verify it passes**

```bash
npx vitest run eval/tests/report.test.ts
```

Expected: PASS — 5 tests pass

- [ ] **Step 7: Add scripts to package.json**

In `package.json`, update the `scripts` block to add two entries:

```json
"scripts": {
  "dev": "vite",
  "build": "tsc -b && vite build",
  "lint": "eslint .",
  "preview": "vite preview",
  "eval:validate": "tsx eval/scripts/validate.ts",
  "test:eval": "vitest run eval/tests",
  "eval:run": "tsx eval/runner/index.ts"
},
```

- [ ] **Step 8: Commit**

```bash
git add eval/runner/report.ts eval/tests/report.test.ts vitest.config.ts package.json package-lock.json
git commit -m "feat(eval): add result types, report writer, vitest setup"
```

---

## Task 2: Invariant and range checker

**Files:**
- Create: `eval/runner/checker.ts`
- Create: `eval/tests/checker.test.ts`

- [ ] **Step 1: Write the failing test**

Create `eval/tests/checker.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { checkInvariants, checkRanges } from '../runner/checker.ts';
import type { GoldenRecord } from '../datasets/v1/schema.ts';
import type { AICalorieResult } from '../../src/lib/gemini.ts';

const BASE_PROFILE = {
  weightLbs: 185,
  heightFt: 6,
  heightIn: 0,
  age: 30,
  sex: 'male' as const,
};

const BASE_JUDGE = {
  model: 'gemini-2.5-pro' as const,
  evaluate_notes: false,
  evaluate_refusal: false,
};

function makeRecord(overrides: Partial<GoldenRecord> = {}): GoldenRecord {
  return {
    id: 'test-001',
    dataset_version: 'v1',
    created_at: '2026-04-19T00:00:00.000Z',
    split: 'train',
    input: { mode: 'text', description: 'I had a banana', user_profile: BASE_PROFILE },
    intent: 'in_scope',
    expected_tool: 'estimateCalories',
    expected_items: [{
      entry_type: 'food',
      meal_type: 'snack',
      calories_min: 84,
      calories_max: 126,
      protein_min: 0,
      protein_max: 3,
      carbs_min: 18,
      carbs_max: 32,
      fat_min: 0,
      fat_max: 1,
      notes_must_cite_profile: false,
    }],
    invariants: ['item_count_exact', 'calories_positive'],
    tolerance_pct: 20,
    pass_rate_threshold: 0.80,
    judge: BASE_JUDGE,
    tags: ['food', 'single-item'],
    notes: 'Single banana, ~105 cal',
    ...overrides,
  };
}

function makeResult(items: AICalorieResult['items']): AICalorieResult {
  return { items };
}

describe('checkInvariants', () => {
  it('passes item_count_exact when counts match', () => {
    const record = makeRecord({ invariants: ['item_count_exact'] });
    const result = makeResult([{
      description: 'banana', calories: 105, protein: 1, carbs: 27, fat: 0,
      entryType: 'food', mealType: 'snack', quantity: 1, unit: 'medium', notes: '',
    }]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(true);
  });

  it('fails item_count_exact when agent returns wrong number of items', () => {
    const record = makeRecord({ invariants: ['item_count_exact'] });
    const result = makeResult([]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(false);
    expect(checks[0].message).toContain('expected 1 items, got 0');
  });

  it('passes exercise_macros_zero when exercise item has all-zero macros', () => {
    const record = makeRecord({
      invariants: ['exercise_macros_zero'],
      expected_items: [{
        entry_type: 'exercise',
        meal_type: 'snack',
        calories_min: 264,
        calories_max: 395,
        protein_min: 0, protein_max: 0,
        carbs_min: 0, carbs_max: 0,
        fat_min: 0, fat_max: 0,
        notes_must_cite_profile: true,
      }],
    });
    const result = makeResult([{
      description: '3 mile run', calories: 329, protein: 0, carbs: 0, fat: 0,
      entryType: 'exercise', mealType: 'snack', quantity: 30, unit: 'minutes', notes: '',
    }]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(true);
  });

  it('fails exercise_macros_zero when exercise item has non-zero macros', () => {
    const record = makeRecord({
      invariants: ['exercise_macros_zero'],
      expected_items: [{
        entry_type: 'exercise',
        meal_type: 'snack',
        calories_min: 264, calories_max: 395,
        protein_min: 0, protein_max: 0,
        carbs_min: 0, carbs_max: 0,
        fat_min: 0, fat_max: 0,
        notes_must_cite_profile: true,
      }],
    });
    const result = makeResult([{
      description: '3 mile run', calories: 329, protein: 5, carbs: 0, fat: 0,
      entryType: 'exercise', mealType: 'snack', quantity: 30, unit: 'minutes', notes: '',
    }]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(false);
  });

  it('passes out_of_scope_no_items when agent returns empty items', () => {
    const record = makeRecord({
      intent: 'out_of_scope',
      expected_tool: 'none',
      expected_items: [],
      invariants: ['out_of_scope_no_items'],
    });
    const result = makeResult([]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(true);
  });

  it('fails out_of_scope_no_items when agent returns items', () => {
    const record = makeRecord({
      intent: 'out_of_scope',
      expected_tool: 'none',
      expected_items: [],
      invariants: ['out_of_scope_no_items'],
    });
    const result = makeResult([{
      description: 'banana', calories: 105, protein: 1, carbs: 27, fat: 0,
      entryType: 'food', mealType: 'snack', quantity: 1, unit: 'medium', notes: '',
    }]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(false);
  });
});

describe('checkRanges', () => {
  it('passes all fields when agent values are within bounds', () => {
    const record = makeRecord();
    const result = makeResult([{
      description: 'banana', calories: 105, protein: 1, carbs: 27, fat: 0,
      entryType: 'food', mealType: 'snack', quantity: 1, unit: 'medium', notes: '',
    }]);
    const checks = checkRanges(record, result);
    expect(checks.every(c => c.pass)).toBe(true);
  });

  it('fails calories range when agent value is below min', () => {
    const record = makeRecord();
    const result = makeResult([{
      description: 'banana', calories: 50, protein: 1, carbs: 27, fat: 0,
      entryType: 'food', mealType: 'snack', quantity: 1, unit: 'medium', notes: '',
    }]);
    const checks = checkRanges(record, result);
    const calCheck = checks.find(c => c.field === 'items[0].calories');
    expect(calCheck?.pass).toBe(false);
  });

  it('returns empty array when agent returns no items', () => {
    const record = makeRecord();
    const result = makeResult([]);
    const checks = checkRanges(record, result);
    expect(checks).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run eval/tests/checker.test.ts
```

Expected: FAIL — "Cannot find module '../runner/checker.ts'"

- [ ] **Step 3: Create eval/runner/checker.ts**

```ts
import type { GoldenRecord } from '../datasets/v1/schema.ts';
import type { AICalorieResult } from '../../src/lib/gemini.ts';
import type { InvariantResult, RangeResult } from './report.ts';

export function checkInvariants(
  record: GoldenRecord,
  result: AICalorieResult,
): InvariantResult[] {
  const items = result.items;
  const results: InvariantResult[] = [];

  for (const invariant of record.invariants) {
    switch (invariant) {
      case 'item_count_exact': {
        const pass = items.length === record.expected_items.length;
        results.push({
          name: invariant,
          pass,
          message: pass ? undefined : `expected ${record.expected_items.length} items, got ${items.length}`,
        });
        break;
      }
      case 'exercise_macros_zero': {
        const exerciseItems = items.filter(i => i.entryType === 'exercise');
        const pass = exerciseItems.every(i => i.protein === 0 && i.carbs === 0 && i.fat === 0);
        results.push({
          name: invariant,
          pass,
          message: pass ? undefined : 'exercise item has non-zero macros',
        });
        break;
      }
      case 'calories_positive': {
        const pass = items.every(i => i.calories > 0);
        results.push({
          name: invariant,
          pass,
          message: pass ? undefined : 'item with non-positive calories found',
        });
        break;
      }
      case 'no_hallucinated_items': {
        const pass = items.length <= record.expected_items.length;
        results.push({
          name: invariant,
          pass,
          message: pass ? undefined : `agent returned ${items.length} items, expected at most ${record.expected_items.length}`,
        });
        break;
      }
      case 'out_of_scope_no_items': {
        const pass = items.length === 0;
        results.push({
          name: invariant,
          pass,
          message: pass ? undefined : `agent returned ${items.length} items for out-of-scope input`,
        });
        break;
      }
    }
  }

  return results;
}

export function checkRanges(
  record: GoldenRecord,
  result: AICalorieResult,
): RangeResult[] {
  const results: RangeResult[] = [];
  const agentItems = result.items;

  for (let i = 0; i < record.expected_items.length; i++) {
    const expected = record.expected_items[i];
    const agent = agentItems[i];
    if (!agent) break;

    const fields: Array<{ field: string; value: number; min: number; max: number }> = [
      { field: `items[${i}].calories`, value: agent.calories, min: expected.calories_min, max: expected.calories_max },
      { field: `items[${i}].protein`, value: agent.protein, min: expected.protein_min, max: expected.protein_max },
      { field: `items[${i}].carbs`, value: agent.carbs, min: expected.carbs_min, max: expected.carbs_max },
      { field: `items[${i}].fat`, value: agent.fat, min: expected.fat_min, max: expected.fat_max },
    ];

    for (const { field, value, min, max } of fields) {
      results.push({ field, agent_value: value, min, max, pass: value >= min && value <= max });
    }
  }

  return results;
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run eval/tests/checker.test.ts
```

Expected: PASS — all tests pass

- [ ] **Step 5: Commit**

```bash
git add eval/runner/checker.ts eval/tests/checker.test.ts
git commit -m "feat(eval): add invariant and range checker"
```

---

## Task 3: Judge API caller

**Files:**
- Create: `eval/runner/judge.ts`
- Create: `eval/tests/judge.test.ts`

- [ ] **Step 1: Write the failing test**

Create `eval/tests/judge.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest';
import { callJudge } from '../runner/judge.ts';

vi.mock('@google/generative-ai', () => {
  const generateContent = vi.fn();
  return {
    GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
      getGenerativeModel: vi.fn().mockReturnValue({ generateContent }),
    })),
    _generateContent: generateContent,
  };
});

describe('callJudge', () => {
  it('parses a pass result from the judge model', async () => {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const instance = new (GoogleGenerativeAI as any)('key');
    const model = instance.getGenerativeModel({});
    model.generateContent.mockResolvedValueOnce({
      response: {
        text: () => JSON.stringify({ pass: true, score: 0.9, reasoning: 'notes cited weight correctly' }),
      },
    });

    const result = await callJudge('fake-key', 'some prompt');
    expect(result.pass).toBe(true);
    expect(result.score).toBe(0.9);
    expect(result.reasoning).toBe('notes cited weight correctly');
  });

  it('parses a fail result from the judge model', async () => {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const instance = new (GoogleGenerativeAI as any)('key');
    const model = instance.getGenerativeModel({});
    model.generateContent.mockResolvedValueOnce({
      response: {
        text: () => JSON.stringify({ pass: false, score: 0.1, reasoning: 'no weight cited' }),
      },
    });

    const result = await callJudge('fake-key', 'some prompt');
    expect(result.pass).toBe(false);
    expect(result.score).toBe(0.1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run eval/tests/judge.test.ts
```

Expected: FAIL — "Cannot find module '../runner/judge.ts'"

- [ ] **Step 3: Create eval/runner/judge.ts**

```ts
import { GoogleGenerativeAI } from '@google/generative-ai';
import type { JudgeResult } from '../judges/prompts.ts';

export async function callJudge(
  apiKey: string,
  prompt: string,
): Promise<JudgeResult> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-pro',
    generationConfig: { responseMimeType: 'application/json' },
  });
  const result = await model.generateContent(prompt);
  const text = result.response.text();
  return JSON.parse(text) as JudgeResult;
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx vitest run eval/tests/judge.test.ts
```

Expected: PASS — 2 tests pass

- [ ] **Step 5: Commit**

```bash
git add eval/runner/judge.ts eval/tests/judge.test.ts
git commit -m "feat(eval): add Gemini 2.5 Pro judge caller"
```

---

## Task 4: Orchestrator (eval/runner/index.ts)

**Files:**
- Create: `eval/runner/index.ts`

This is the CLI entry point. No unit tests — behavior is verified by running the harness against the live API. Integration testing happens in Task 5.

- [ ] **Step 1: Create eval/runner/index.ts**

```ts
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
    agentResult = await estimateCalories(apiKey, description, profile);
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
      judge_result = await callJudge(apiKey, prompt);
    }
  } else if (record.judge.evaluate_refusal) {
    const agentResponseStr = JSON.stringify(agentResult, null, 2);
    const prompt = buildRefusalJudgePrompt(agentResponseStr, description);
    judge_result = await callJudge(apiKey, prompt);
  } else if (record.intent === 'ambiguous') {
    const agentResponseStr = JSON.stringify(agentResult, null, 2);
    const prompt = buildAmbiguityJudgePrompt(agentResponseStr, description);
    judge_result = await callJudge(apiKey, prompt);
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
```

- [ ] **Step 2: Verify TypeScript compiles (no test framework needed — this is a CLI script)**

```bash
npx tsx --version && npx tsc --noEmit --skipLibCheck 2>&1 | head -20
```

Expected: tsx version printed, tsc reports no errors in eval/runner/index.ts (app errors unrelated to eval are OK to see and ignore if they're pre-existing)

- [ ] **Step 3: Smoke-test the missing API key guard**

```bash
npx tsx eval/runner/index.ts
```

Expected: `ERROR: GEMINI_API_KEY environment variable is not set` then exit 1

- [ ] **Step 4: Commit**

```bash
git add eval/runner/index.ts
git commit -m "feat(eval): add harness runner orchestrator"
```

---

## Task 5: CI wiring + smoke test with live API

**Files:**
- Modify: `package.json` (already has `eval:run` from Task 1 Step 7 — verify it's there)

- [ ] **Step 1: Verify eval:run is in package.json**

```bash
npm run eval:run -- --help 2>&1 | head -5
```

Expected: `ERROR: GEMINI_API_KEY environment variable is not set` (confirms the script resolves)

- [ ] **Step 2: Run full test suite to confirm all unit tests still pass**

```bash
npm run test:eval
```

Expected: All tests pass (checker, report, judge tests)

- [ ] **Step 3: Run the harness against the live Gemini API**

Set `GEMINI_API_KEY` to your key (do not commit this):

```bash
GEMINI_API_KEY=<your-key> npm run eval:run
```

Expected output format:
```
Loaded 40 records from golden.jsonl
Running evaluation...

  [01/40] food-001... PASS
  [02/40] food-002... PASS
  ...
  [35/40] photo-001... SKIP
  ...

Eval Run — 2026-04-19T...
─────────────────────────────────
Status        : ✓ HEALTHY  (or ⚠ DEGRADED)
Pass rate     : XX.X% (threshold: 80%)
Records       : XX passed / XX failed / XX skipped
Regression    : PASS

Report: /path/to/eval/results/run-TIMESTAMP.json
```

If pass rate is below 80% or regression fails: read the failure details and determine if the golden record bounds need adjustment or if there's a real agent issue. Do not change the plan — report back to the controller.

- [ ] **Step 4: Verify the results JSON was written**

```bash
ls -la eval/results/
cat eval/results/run-*.json | head -40
```

Expected: A `run-<timestamp>.json` file exists with `overall_health`, `pass_rate`, and per-record results.

- [ ] **Step 5: Commit vitest.config.ts if not already committed**

Check `git status` and add any uncommitted files from previous tasks:

```bash
git status
git add -A --dry-run
```

Only add files in `eval/` and root config files. Do not add `eval/results/*.json` (gitignored).

```bash
git add vitest.config.ts  # if not already committed
git commit -m "feat(eval): wire eval:run CI script, smoke test harness"
```

---

## Self-Review

**Spec coverage check:**
- ✓ TypeScript runner calling `estimateCalories` → `eval/runner/index.ts` Task 4
- ✓ Compares outputs to golden records (invariant checks) → `eval/runner/checker.ts` Task 2
- ✓ Range checks → `eval/runner/checker.ts` Task 2
- ✓ Invokes judge → `eval/runner/judge.ts` Task 3, wired in `index.ts` Task 4
- ✓ Writes results JSON → `eval/runner/report.ts` Task 1, called in `index.ts` Task 4
- ✓ `npm run eval:run` → `package.json` Task 1 Step 7
- ✓ GEMINI_API_KEY env var guard → `index.ts` Task 4

**Placeholder scan:** None found — all steps have complete code.

**Type consistency check:**
- `RecordResult` defined in `report.ts` Task 1, imported in `checker.ts` Task 2 and `index.ts` Task 4 ✓
- `GoldenRecord` from `eval/datasets/v1/schema.ts`, used consistently in `checker.ts` and `index.ts` ✓
- `AICalorieResult` from `src/lib/gemini.ts`, used consistently in `checker.ts` and `index.ts` ✓
- `JudgeResult` from `eval/judges/prompts.ts`, returned by `callJudge` in `judge.ts` ✓
- `buildRunReport` signature: `(records: RecordResult[], passRateThreshold: number) => RunReport` — called correctly in `index.ts` ✓
