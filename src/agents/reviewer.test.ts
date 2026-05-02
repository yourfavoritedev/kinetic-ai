import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { runReviewerAgent } from './reviewer.ts';
import { createDecisionState } from './decision-state.ts';

vi.mock('@google/generative-ai');

function mockGeminiText(json: unknown) {
  const text = vi.fn().mockReturnValue(JSON.stringify(json));
  const generateContent = vi.fn().mockResolvedValue({ response: { text } });
  const getGenerativeModel = vi.fn().mockReturnValue({ generateContent });
  vi.mocked(GoogleGenerativeAI).mockImplementation(
    function() { return { getGenerativeModel }; } as unknown as typeof GoogleGenerativeAI,
  );
}

const MOCK_RESULT = {
  items: [{
    description: 'Burger', calories: 520, protein: 30, carbs: 45, fat: 22,
    entryType: 'food' as const, mealType: 'lunch' as const,
    quantity: 1, unit: 'piece', notes: 'Standard burger estimate',
  }],
};

beforeEach(() => vi.clearAllMocks());

describe('runReviewerAgent', () => {
  it('returns pass: true for good quality aligned output', async () => {
    mockGeminiText({
      output_quality: 'good', intent_alignment: 'confirmed',
      pass: true, issues: [], retry_hint: null,
    });
    const review = await runReviewerAgent('key', {
      result: MOCK_RESULT,
      decisionState: { ...createDecisionState(), current_intent: 'food_logging' },
      userProfile: { weightLbs: 170, heightFt: 5, heightIn: 10, age: 30, sex: 'male' },
    });
    expect(review.pass).toBe(true);
    expect(review.output_quality).toBe('good');
    expect(review.intent_alignment).toBe('confirmed');
  });

  it('returns pass: false with retry_hint for quality failure', async () => {
    mockGeminiText({
      output_quality: 'poor', intent_alignment: 'confirmed',
      pass: false, issues: ['calories too low for a burger'], retry_hint: 'Use standard fast food burger data',
    });
    const review = await runReviewerAgent('key', {
      result: MOCK_RESULT,
      decisionState: createDecisionState(),
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(review.pass).toBe(false);
    expect(review.retry_hint).toBe('Use standard fast food burger data');
  });

  it('returns pass: false with misaligned intent', async () => {
    mockGeminiText({
      output_quality: 'good', intent_alignment: 'misaligned',
      pass: false, issues: ['user asked about exercise but got food results'], retry_hint: null,
    });
    const review = await runReviewerAgent('key', {
      result: MOCK_RESULT,
      decisionState: { ...createDecisionState(), current_intent: 'exercise_logging' },
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(review.pass).toBe(false);
    expect(review.intent_alignment).toBe('misaligned');
  });

  it('normalizes empty string retry_hint to null', async () => {
    mockGeminiText({
      output_quality: 'good', intent_alignment: 'confirmed',
      pass: true, issues: [], retry_hint: '',
    });
    const review = await runReviewerAgent('key', {
      result: MOCK_RESULT,
      decisionState: { ...createDecisionState(), current_intent: 'food_logging' as const },
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(review.retry_hint).toBeNull();
  });
});
