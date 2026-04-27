import { estimateCalories, type UserProfile } from '../../lib/gemini.ts';
import type { WorkerEvidence } from '../types.ts';

type WorkerInput = { task: string; userProfile: UserProfile };

export async function runFoodWorker(apiKey: string, input: WorkerInput): Promise<WorkerEvidence> {
  const result = await estimateCalories(apiKey, input.task, input.userProfile);
  const foodOnly = result.items.filter(i => i.entryType === 'food');
  const assumptions = foodOnly.length < result.items.length
    ? ['filtered non-food items'] : [];
  return {
    result: { items: foodOnly },
    completed_step: 'food_estimate',
    assumptions,
    confidence_impact: foodOnly.length === 0 ? -0.20 : -0.05,
  };
}
