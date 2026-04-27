import { estimateCalories, type UserProfile } from '../../lib/gemini.ts';
import type { WorkerEvidence } from '../types.ts';

type WorkerInput = { task: string; userProfile: UserProfile };

export async function runExerciseWorker(apiKey: string, input: WorkerInput): Promise<WorkerEvidence> {
  const result = await estimateCalories(apiKey, input.task, input.userProfile);
  const exerciseOnly = result.items.filter(i => i.entryType === 'exercise');
  const assumptions = exerciseOnly.length < result.items.length
    ? ['filtered non-exercise items'] : [];
  return {
    result: { items: exerciseOnly },
    completed_step: 'exercise_estimate',
    assumptions,
    confidence_impact: exerciseOnly.length === 0 ? -0.20 : -0.03,
  };
}
