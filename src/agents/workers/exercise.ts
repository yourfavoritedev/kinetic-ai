// src/agents/workers/exercise.ts
import { runWorkerCore, type WorkerInput } from './_shared.ts';
import type { WorkerEvidence } from '../types.ts';

export async function runExerciseWorker(apiKey: string, input: WorkerInput): Promise<WorkerEvidence> {
  return runWorkerCore(apiKey, input, 'exercise', 'exercise_estimate', -0.03);
}
