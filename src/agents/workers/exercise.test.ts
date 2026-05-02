import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runExerciseWorker } from './exercise.ts';

vi.mock('../../lib/gemini.ts', () => ({
  estimateCalories: vi.fn(),
}));

import { estimateCalories } from '../../lib/gemini.ts';

const MOCK_EXERCISE_RESULT = {
  items: [{
    description: '30 min run', calories: 280, protein: 0,
    carbs: 0, fat: 0, entryType: 'exercise' as const, mealType: 'snack' as const,
    quantity: 30, unit: 'minutes', notes: 'MET 8 × 70kg × 0.5h = 280 kcal',
  }],
};

beforeEach(() => vi.clearAllMocks());

describe('runExerciseWorker', () => {
  it('calls estimateCalories and wraps result in WorkerEvidence', async () => {
    vi.mocked(estimateCalories).mockResolvedValue(MOCK_EXERCISE_RESULT);
    const evidence = await runExerciseWorker('key', {
      task: 'Calculate calories burned for 30 min run',
      userProfile: { weightLbs: 154, heightFt: 5, heightIn: 8, age: 28, sex: 'female' },
    });
    expect(evidence.result.items).toHaveLength(1);
    expect(evidence.result.items[0]?.entryType).toBe('exercise');
    expect(evidence.completed_step).toBe('exercise_estimate');
    expect(evidence.confidence_impact).toBe(-0.03);
  });

  it('filters out food items from exercise worker result', async () => {
    vi.mocked(estimateCalories).mockResolvedValue({
      items: [
        { description: 'Apple', calories: 95, protein: 0, carbs: 25, fat: 0,
          entryType: 'food' as const, mealType: 'snack' as const, quantity: 1, unit: 'piece', notes: '' },
        MOCK_EXERCISE_RESULT.items[0]!,
      ],
    });
    const evidence = await runExerciseWorker('key', {
      task: 'Calculate run',
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(evidence.result.items.every(i => i.entryType === 'exercise')).toBe(true);
  });

  it('returns -0.20 confidence_impact when no exercise items found', async () => {
    vi.mocked(estimateCalories).mockResolvedValue({ items: [] });
    const evidence = await runExerciseWorker('key', {
      task: 'Calculate something unknown',
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(evidence.result.items).toHaveLength(0);
    expect(evidence.confidence_impact).toBe(-0.20);
  });
});
