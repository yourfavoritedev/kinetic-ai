import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runFoodWorker } from './food.ts';

vi.mock('../../lib/gemini.ts', () => ({
  estimateCalories: vi.fn(),
}));

import { estimateCalories } from '../../lib/gemini.ts';

const MOCK_FOOD_RESULT = {
  items: [{
    description: 'Cheeseburger', calories: 520, protein: 30,
    carbs: 45, fat: 22, entryType: 'food' as const, mealType: 'lunch' as const,
    quantity: 1, unit: 'piece', notes: 'Standard fast food cheeseburger',
  }],
};

beforeEach(() => vi.clearAllMocks());

describe('runFoodWorker', () => {
  it('calls estimateCalories and wraps result in WorkerEvidence', async () => {
    vi.mocked(estimateCalories).mockResolvedValue(MOCK_FOOD_RESULT);
    const evidence = await runFoodWorker('key', {
      task: 'Estimate calories for a cheeseburger',
      userProfile: { weightLbs: 170, heightFt: 5, heightIn: 10, age: 30, sex: 'male' },
    });
    expect(evidence.result.items).toHaveLength(1);
    expect(evidence.result.items[0]?.entryType).toBe('food');
    expect(evidence.completed_step).toBe('food_estimate');
    expect(evidence.confidence_impact).toBe(-0.05);
  });

  it('filters out exercise items from food worker result', async () => {
    vi.mocked(estimateCalories).mockResolvedValue({
      items: [
        { ...MOCK_FOOD_RESULT.items[0]!, entryType: 'food' as const },
        { description: 'Run', calories: 300, protein: 0, carbs: 0, fat: 0,
          entryType: 'exercise' as const, mealType: 'snack' as const, quantity: 30, unit: 'minutes', notes: '' },
      ],
    });
    const evidence = await runFoodWorker('key', {
      task: 'Estimate cheeseburger',
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(evidence.result.items.every(i => i.entryType === 'food')).toBe(true);
  });

  it('returns -0.20 confidence_impact when no food items found', async () => {
    vi.mocked(estimateCalories).mockResolvedValue({ items: [] });
    const evidence = await runFoodWorker('key', {
      task: 'Estimate something unknown',
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(evidence.result.items).toHaveLength(0);
    expect(evidence.confidence_impact).toBe(-0.20);
  });
});
