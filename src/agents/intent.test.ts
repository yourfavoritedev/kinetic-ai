import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { runIntentAgent } from './intent.ts';
import { createDecisionState } from './decision-state.ts';
import type { IntentDecision } from './types.ts';

vi.mock('@google/generative-ai');

function mockGeminiText(json: unknown) {
  const text = vi.fn().mockReturnValue(JSON.stringify(json));
  const generateContent = vi.fn().mockResolvedValue({ response: { text } });
  const getGenerativeModel = vi.fn().mockReturnValue({ generateContent });
  vi.mocked(GoogleGenerativeAI).mockImplementation(
    function() { return { getGenerativeModel } as unknown as GoogleGenerativeAI; },
  );
  return { generateContent };
}

const BASE_DECISION: IntentDecision = {
  intent_status: 'confirmed',
  current_intent: 'food_logging',
  confidence: 0.85,
  completeness: 0.90,
  ambiguity_penalty: 0.10,
  missing_slots: [],
  next_action: 'orchestrate',
  clarifying_question: null,
};

beforeEach(() => vi.clearAllMocks());

describe('runIntentAgent — initial_discovery', () => {
  it('returns parsed IntentDecision from Gemini response', async () => {
    mockGeminiText(BASE_DECISION);
    const result = await runIntentAgent('key', {
      mode: 'initial_discovery',
      message: 'I had a burger for lunch',
      history: [],
      decisionState: createDecisionState(),
    });
    expect(result.intent_status).toBe('confirmed');
    expect(result.current_intent).toBe('food_logging');
    expect(result.next_action).toBe('orchestrate');
    expect(result.clarifying_question).toBeNull();
  });

  it('returns clarify action when Gemini returns clarifying_question', async () => {
    mockGeminiText({
      ...BASE_DECISION,
      intent_status: 'uncertain',
      next_action: 'clarify',
      clarifying_question: 'How big was the burger?',
      missing_slots: ['portion_size'],
    });
    const result = await runIntentAgent('key', {
      mode: 'initial_discovery',
      message: 'I had a burger',
      history: [],
      decisionState: createDecisionState(),
    });
    expect(result.next_action).toBe('clarify');
    expect(result.clarifying_question).toBe('How big was the burger?');
  });

  it('normalizes empty string clarifying_question to null', async () => {
    mockGeminiText({ ...BASE_DECISION, clarifying_question: '' });
    const result = await runIntentAgent('key', {
      mode: 'initial_discovery',
      message: 'I had a burger',
      history: [],
      decisionState: createDecisionState(),
    });
    expect(result.clarifying_question).toBeNull();
  });
});

describe('runIntentAgent — post_worker_checkpoint', () => {
  it('returns confirmed when worker output matches intent', async () => {
    mockGeminiText({ ...BASE_DECISION, next_action: 'review' });
    const result = await runIntentAgent('key', {
      mode: 'post_worker_checkpoint',
      message: 'I had a burger',
      history: [],
      decisionState: { ...createDecisionState(), current_intent: 'food_logging' },
      workerOutput: { items: [{ description: 'Burger', calories: 500, protein: 25, carbs: 40, fat: 20, entryType: 'food', mealType: 'lunch', quantity: 1, unit: 'piece', notes: '' }] },
    });
    expect(result.next_action).toBe('review');
  });
});

describe('runIntentAgent — review_alignment_checkpoint', () => {
  it('returns approve when reviewer passed', async () => {
    mockGeminiText({ ...BASE_DECISION, next_action: 'approve' });
    const result = await runIntentAgent('key', {
      mode: 'review_alignment_checkpoint',
      message: 'I had a burger',
      history: [],
      decisionState: createDecisionState(),
      reviewEvidence: {
        output_quality: 'good', intent_alignment: 'confirmed',
        pass: true, issues: [], retry_hint: null,
      },
      attempt: 0,
    });
    expect(result.next_action).toBe('approve');
  });
});
