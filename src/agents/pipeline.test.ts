import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runPipeline } from './pipeline.ts';
import type { IntentDecision, OrchestrationPlan, WorkerEvidence, ReviewResult, Session } from './types.ts';

vi.mock('./intent.ts');
vi.mock('./orchestrator.ts');
vi.mock('./workers/food.ts');
vi.mock('./workers/exercise.ts');
vi.mock('./reviewer.ts');
vi.mock('./persistence.ts');

import { runIntentAgent } from './intent.ts';
import { runOrchestratorAgent } from './orchestrator.ts';
import { runFoodWorker } from './workers/food.ts';
import { runExerciseWorker } from './workers/exercise.ts';
import { runReviewerAgent } from './reviewer.ts';
import { loadOrInitDecisionState, persistDecisionState } from './persistence.ts';
import { createDecisionState } from './decision-state.ts';

const MOCK_SESSION: Session = { id: 'test-session', messages: [] };
const MOCK_API_KEY = 'test-key';

const FOOD_INTENT: IntentDecision = {
  intent_status: 'confirmed', current_intent: 'food_logging',
  confidence: 0.90, completeness: 0.95, ambiguity_penalty: 0.05,
  missing_slots: [], next_action: 'orchestrate', clarifying_question: null,
};

const FOOD_PLAN: OrchestrationPlan = {
  agents: ['food'],
  tasks: { food: 'Estimate burger calories', exercise: '' },
};

const FOOD_WORKER_EVIDENCE: WorkerEvidence = {
  result: { items: [{ description: 'Burger', calories: 520, protein: 30, carbs: 45, fat: 22,
    entryType: 'food', mealType: 'lunch', quantity: 1, unit: 'piece', notes: '' }] },
  completed_step: 'food_estimate', assumptions: [], confidence_impact: -0.05,
};

const REVIEW_PASS: ReviewResult = {
  output_quality: 'good', intent_alignment: 'confirmed',
  pass: true, issues: [], retry_hint: null,
};

const CHECKPOINT_REVIEW: IntentDecision = {
  ...FOOD_INTENT, next_action: 'review',
};

const CHECKPOINT_APPROVE: IntentDecision = {
  ...FOOD_INTENT, next_action: 'approve',
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadOrInitDecisionState).mockResolvedValue(createDecisionState());
  vi.mocked(persistDecisionState).mockResolvedValue(undefined);
  vi.mocked(runExerciseWorker).mockResolvedValue({
    result: { items: [] }, completed_step: 'exercise_estimate', assumptions: [], confidence_impact: -0.03,
  });
});

describe('runPipeline — CP1 clarification', () => {
  it('returns clarification when CP1 intent is not ready', async () => {
    vi.mocked(runIntentAgent).mockResolvedValue({
      ...FOOD_INTENT,
      intent_status: 'uncertain',
      next_action: 'clarify',
      missing_slots: ['portion_size'],
      clarifying_question: 'How big was the burger?',
    });

    const result = await runPipeline('I had a burger', MOCK_SESSION, MOCK_API_KEY, {
      weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null,
    });

    expect(result.type).toBe('clarification');
    if (result.type === 'clarification') {
      expect(result.message).toBe('How big was the burger?');
    }
    expect(persistDecisionState).toHaveBeenCalledOnce();
    expect(runOrchestratorAgent).not.toHaveBeenCalled();
  });
});

describe('runPipeline — happy path', () => {
  it('returns result when CP1 passes, workers succeed, reviewer approves on first try', async () => {
    vi.mocked(runIntentAgent)
      .mockResolvedValueOnce(FOOD_INTENT)           // CP1
      .mockResolvedValueOnce(CHECKPOINT_REVIEW)     // CP2
      .mockResolvedValueOnce(CHECKPOINT_APPROVE);   // CP3 in RALPH

    vi.mocked(runOrchestratorAgent).mockResolvedValue(FOOD_PLAN);
    vi.mocked(runFoodWorker).mockResolvedValue(FOOD_WORKER_EVIDENCE);
    vi.mocked(runReviewerAgent).mockResolvedValue(REVIEW_PASS);

    const result = await runPipeline('I had a burger', MOCK_SESSION, MOCK_API_KEY, {
      weightLbs: 170, heightFt: 5, heightIn: 10, age: 30, sex: 'male',
    });

    expect(result.type).toBe('result');
    if (result.type === 'result') {
      expect(result.data.items).toHaveLength(1);
      expect(result.data.items[0]?.description).toBe('Burger');
    }
    expect(runOrchestratorAgent).toHaveBeenCalledOnce();
    expect(runFoodWorker).toHaveBeenCalledOnce();
    expect(runReviewerAgent).toHaveBeenCalledOnce();
  });
});

describe('runPipeline — RALPH quality retry', () => {
  it('retries workers on quality failure then approves on second attempt', async () => {
    vi.mocked(runIntentAgent)
      .mockResolvedValueOnce(FOOD_INTENT)            // CP1
      .mockResolvedValueOnce(CHECKPOINT_REVIEW)      // CP2
      .mockResolvedValueOnce({ ...FOOD_INTENT, next_action: 'reroute', intent_status: 'confirmed' })  // CP3 attempt 0 — quality fail
      .mockResolvedValueOnce(CHECKPOINT_APPROVE);    // CP3 attempt 1 — approve

    vi.mocked(runOrchestratorAgent).mockResolvedValue(FOOD_PLAN);
    vi.mocked(runFoodWorker).mockResolvedValue(FOOD_WORKER_EVIDENCE);
    vi.mocked(runReviewerAgent)
      .mockResolvedValueOnce({ output_quality: 'poor', intent_alignment: 'confirmed',
        pass: false, issues: ['calories too low'], retry_hint: 'use standard data' })
      .mockResolvedValueOnce(REVIEW_PASS);

    const result = await runPipeline('I had a burger', MOCK_SESSION, MOCK_API_KEY, {
      weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null,
    });

    expect(result.type).toBe('result');
    expect(runReviewerAgent).toHaveBeenCalledTimes(2);
    expect(runFoodWorker).toHaveBeenCalledTimes(2); // initial + retry
  });
});

describe('runPipeline — CP2 clarification', () => {
  it('returns clarification when CP2 detects shifted intent requiring user input', async () => {
    vi.mocked(runIntentAgent)
      .mockResolvedValueOnce(FOOD_INTENT)   // CP1
      .mockResolvedValueOnce({              // CP2 — shifted with question
        ...FOOD_INTENT,
        intent_status: 'shifted',
        next_action: 'clarify',
        clarifying_question: 'Did you mean calories in the food or calories burned?',
      });

    vi.mocked(runOrchestratorAgent).mockResolvedValue(FOOD_PLAN);
    vi.mocked(runFoodWorker).mockResolvedValue(FOOD_WORKER_EVIDENCE);

    const result = await runPipeline('I had a burger', MOCK_SESSION, MOCK_API_KEY, {
      weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null,
    });

    expect(result.type).toBe('clarification');
    if (result.type === 'clarification') {
      expect(result.message).toBe('Did you mean calories in the food or calories burned?');
    }
    expect(persistDecisionState).toHaveBeenCalledOnce();
    expect(runReviewerAgent).not.toHaveBeenCalled();
  });
});

describe('runPipeline — RALPH intent-shifted reroute', () => {
  it('re-orchestrates with new plan when RALPH detects intent shift', async () => {
    const EXERCISE_PLAN: OrchestrationPlan = {
      agents: ['exercise'],
      tasks: { food: '', exercise: 'Calculate run calories' },
    };
    const EXERCISE_EVIDENCE: WorkerEvidence = {
      result: { items: [{ description: '30 min run', calories: 280, protein: 0, carbs: 0, fat: 0,
        entryType: 'exercise', mealType: 'snack', quantity: 30, unit: 'minutes', notes: '' }] },
      completed_step: 'exercise_estimate', assumptions: [], confidence_impact: -0.03,
    };

    vi.mocked(runIntentAgent)
      .mockResolvedValueOnce(FOOD_INTENT)             // CP1
      .mockResolvedValueOnce(CHECKPOINT_REVIEW)       // CP2
      .mockResolvedValueOnce({                        // CP3 attempt 0 — intent shifted
        ...FOOD_INTENT,
        intent_status: 'shifted',
        current_intent: 'exercise_logging',
        next_action: 'reroute',
        clarifying_question: null,
      })
      .mockResolvedValueOnce(CHECKPOINT_APPROVE);     // CP3 attempt 1 — approve

    vi.mocked(runOrchestratorAgent)
      .mockResolvedValueOnce(FOOD_PLAN)              // initial orchestration
      .mockResolvedValueOnce(EXERCISE_PLAN);         // re-orchestration after shift

    vi.mocked(runFoodWorker).mockResolvedValue(FOOD_WORKER_EVIDENCE);
    vi.mocked(runExerciseWorker).mockResolvedValue(EXERCISE_EVIDENCE);
    vi.mocked(runReviewerAgent).mockResolvedValue(REVIEW_PASS);

    const result = await runPipeline('I went for a run', MOCK_SESSION, MOCK_API_KEY, {
      weightLbs: 154, heightFt: 5, heightIn: 8, age: 28, sex: 'female',
    });

    expect(result.type).toBe('result');
    expect(runOrchestratorAgent).toHaveBeenCalledTimes(2); // initial + re-orchestrate
    expect(runExerciseWorker).toHaveBeenCalledOnce();
  });
});
