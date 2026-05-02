// src/agents/workers/food.ts
import { runWorkerCore, type WorkerInput } from './_shared.ts';
import type { WorkerEvidence } from '../types.ts';

export type { WorkerInput };

// Food results are penalized slightly more than exercise (-0.05 vs -0.03) because
// portion estimation has higher inherent uncertainty than duration-based exercise.
export async function runFoodWorker(apiKey: string, input: WorkerInput): Promise<WorkerEvidence> {
  return runWorkerCore(apiKey, input, 'food', 'food_estimate', -0.05);
}
