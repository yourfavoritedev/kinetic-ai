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
        const expected = record.expected_items.length;
        results.push({
          name: invariant,
          pass,
          message: pass ? undefined : `expected ${expected} ${expected === 1 ? 'item' : 'items'}, got ${items.length}`,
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
    if (!agent) {
      // Agent returned fewer items than expected — emit failed results for missing comparisons
      results.push(
        { field: `items[${i}].calories`, agent_value: 0, min: expected.calories_min, max: expected.calories_max, pass: false },
        { field: `items[${i}].protein`, agent_value: 0, min: expected.protein_min, max: expected.protein_max, pass: false },
        { field: `items[${i}].carbs`, agent_value: 0, min: expected.carbs_min, max: expected.carbs_max, pass: false },
        { field: `items[${i}].fat`, agent_value: 0, min: expected.fat_min, max: expected.fat_max, pass: false },
      );
      continue;
    }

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
