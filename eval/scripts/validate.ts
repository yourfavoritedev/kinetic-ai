import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GoldenRecordSchema } from '../datasets/v1/schema.ts';

const GOLDEN_PATH = resolve('eval/datasets/v1/golden.jsonl');
const EXPECTED_TOTAL = 40;

function validateGoldenDataset(): void {
  let raw: string;
  try {
    raw = readFileSync(GOLDEN_PATH, 'utf-8');
  } catch {
    console.error(`ERROR: golden.jsonl not found at ${GOLDEN_PATH}`);
    process.exit(1);
  }

  const lines = raw.split('\n').filter(l => l.trim().length > 0);
  const errors: string[] = [];
  const splitCounts = { train: 0, test: 0, regression: 0 };
  const ids = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    let parsed: unknown;

    try {
      parsed = JSON.parse(lines[i]);
    } catch {
      errors.push(`Line ${lineNum}: invalid JSON`);
      continue;
    }

    const result = GoldenRecordSchema.safeParse(parsed);
    if (!result.success) {
      for (const issue of result.error.issues) {
        errors.push(`Line ${lineNum}: ${issue.path.join('.')} — ${issue.message}`);
      }
      continue;
    }

    const record = result.data;

    if (ids.has(record.id)) {
      errors.push(`Line ${lineNum}: duplicate id "${record.id}"`);
    }
    ids.add(record.id);

    for (const item of record.expected_items) {
      if (item.calories_min > item.calories_max) {
        errors.push(`Line ${lineNum} [${record.id}]: calories_min > calories_max`);
      }
      if (item.protein_min > item.protein_max) {
        errors.push(`Line ${lineNum} [${record.id}]: protein_min > protein_max`);
      }
      if (item.carbs_min > item.carbs_max) {
        errors.push(`Line ${lineNum} [${record.id}]: carbs_min > carbs_max`);
      }
      if (item.fat_min > item.fat_max) {
        errors.push(`Line ${lineNum} [${record.id}]: fat_min > fat_max`);
      }
    }

    if (record.intent === 'out_of_scope' && record.expected_items.length > 0) {
      errors.push(`Line ${lineNum} [${record.id}]: out_of_scope record must have empty expected_items`);
    }

    if (record.invariants.includes('exercise_macros_zero')) {
      const hasExercise = record.expected_items.some(i => i.entry_type === 'exercise');
      if (!hasExercise) {
        errors.push(`Line ${lineNum} [${record.id}]: exercise_macros_zero invariant but no exercise items`);
      }
    }

    splitCounts[record.split]++;
  }

  console.log(`\nValidation report`);
  console.log(`─────────────────`);
  console.log(`Total records : ${lines.length} (expected ${EXPECTED_TOTAL})`);
  console.log(`  train       : ${splitCounts.train}`);
  console.log(`  test        : ${splitCounts.test}`);
  console.log(`  regression  : ${splitCounts.regression}`);

  if (lines.length !== EXPECTED_TOTAL) {
    errors.push(`Expected ${EXPECTED_TOTAL} records, found ${lines.length}`);
  }

  if (errors.length > 0) {
    console.log(`\nErrors (${errors.length}):`);
    for (const e of errors) console.log(`  ✗ ${e}`);
    process.exit(1);
  }

  console.log(`\n✓ All ${lines.length} records valid\n`);
}

validateGoldenDataset();
