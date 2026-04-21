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
    expect(checks[0].message).toContain('expected 1 item, got 0');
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

  it('passes no_hallucinated_items when agent item count does not exceed expected', () => {
    const record = makeRecord({ invariants: ['no_hallucinated_items'] });
    const result = makeResult([{
      description: 'banana', calories: 105, protein: 1, carbs: 27, fat: 0,
      entryType: 'food', mealType: 'snack', quantity: 1, unit: 'medium', notes: '',
    }]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(true);
  });

  it('fails no_hallucinated_items when agent returns more items than expected', () => {
    const record = makeRecord({ invariants: ['no_hallucinated_items'] });
    const result = makeResult([
      { description: 'banana', calories: 105, protein: 1, carbs: 27, fat: 0, entryType: 'food', mealType: 'snack', quantity: 1, unit: 'medium', notes: '' },
      { description: 'apple', calories: 80, protein: 0, carbs: 21, fat: 0, entryType: 'food', mealType: 'snack', quantity: 1, unit: 'medium', notes: '' },
    ]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(false);
  });

  it('passes calories_positive when all items have positive calories', () => {
    const record = makeRecord({ invariants: ['calories_positive'] });
    const result = makeResult([{
      description: 'banana', calories: 105, protein: 1, carbs: 27, fat: 0,
      entryType: 'food', mealType: 'snack', quantity: 1, unit: 'medium', notes: '',
    }]);
    const checks = checkInvariants(record, result);
    expect(checks[0].pass).toBe(true);
  });

  it('fails calories_positive when an item has zero or negative calories', () => {
    const record = makeRecord({ invariants: ['calories_positive'] });
    const result = makeResult([{
      description: 'diet coke', calories: 0, protein: 0, carbs: 0, fat: 0,
      entryType: 'food', mealType: 'snack', quantity: 1, unit: 'can', notes: '',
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

  it('emits failed range results when agent returns fewer items than expected', () => {
    const record = makeRecord();
    const result = makeResult([]);
    const checks = checkRanges(record, result);
    expect(checks).toHaveLength(4);
    expect(checks.every(c => !c.pass)).toBe(true);
    expect(checks[0].field).toBe('items[0].calories');
  });
});
