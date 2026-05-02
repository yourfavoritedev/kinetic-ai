// src/agents/workers/_shared.ts
import { estimateCalories, type UserProfile } from '../../lib/gemini.ts';
import type { WorkerEvidence } from '../types.ts';
import type { AICalorieItem } from '../../lib/gemini.ts';

export type WorkerInput = { task: string; userProfile: UserProfile };

type EntryType = AICalorieItem['entryType'];

// Workers always apply a negative confidence impact because even correct results
// introduce estimation uncertainty. Empty results apply a larger penalty (-0.20).
export async function runWorkerCore(
  apiKey: string,
  input: WorkerInput,
  entryType: EntryType,
  completedStep: string,
  nonEmptyImpact: number,
): Promise<WorkerEvidence> {
  const result = await estimateCalories(apiKey, input.task, input.userProfile);
  const filtered = result.items.filter(i => i.entryType === entryType);
  const assumptions = filtered.length < result.items.length
    ? [`filtered non-${entryType} items`] : [];
  return {
    result: { items: filtered },
    completed_step: completedStep,
    assumptions,
    confidence_impact: filtered.length === 0 ? -0.20 : nonEmptyImpact,
  };
}
