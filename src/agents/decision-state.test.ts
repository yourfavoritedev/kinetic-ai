import { describe, it, expect } from 'vitest';
import { createDecisionState, DecisionStateLayer } from './decision-state.ts';
import type { IntentDecision, WorkerEvidence, ReviewResult } from './types.ts';

const BASE_INTENT: IntentDecision = {
  intent_status: 'confirmed',
  current_intent: 'food_logging',
  confidence: 0.85,
  completeness: 0.90,
  ambiguity_penalty: 0.10,
  missing_slots: [],
  next_action: 'orchestrate',
  clarifying_question: null,
};

describe('createDecisionState', () => {
  it('returns initial state with clarify action', () => {
    const state = createDecisionState();
    expect(state.recommended_next_action).toBe('clarify');
    expect(state.intent_confidence).toBe(0);
    expect(state.missing_slots).toEqual([]);
  });
});

describe('DecisionStateLayer.ingestIntentDecision', () => {
  it('sets recommended_next_action to orchestrate when intent is confirmed and ready', () => {
    const dsl = new DecisionStateLayer();
    dsl.ingestIntentDecision(BASE_INTENT);
    expect(dsl.state.recommended_next_action).toBe('orchestrate');
    expect(dsl.state.current_intent).toBe('food_logging');
  });

  it('sets recommended_next_action to clarify when missing_slots present', () => {
    const dsl = new DecisionStateLayer();
    dsl.ingestIntentDecision({ ...BASE_INTENT, missing_slots: ['portion_size'], next_action: 'clarify' });
    expect(dsl.state.recommended_next_action).toBe('clarify');
  });

  it('sets recommended_next_action to reroute on shifted intent with no clarifying question', () => {
    const dsl = new DecisionStateLayer();
    dsl.ingestIntentDecision({
      ...BASE_INTENT,
      intent_status: 'shifted',
      next_action: 'reroute',
      clarifying_question: null,
    });
    expect(dsl.state.recommended_next_action).toBe('reroute');
  });

  it('sets recommended_next_action to clarify on shifted intent with a clarifying question', () => {
    const dsl = new DecisionStateLayer();
    dsl.ingestIntentDecision({
      ...BASE_INTENT,
      intent_status: 'shifted',
      next_action: 'clarify',
      clarifying_question: 'Was that a meal or a snack?',
    });
    expect(dsl.state.recommended_next_action).toBe('clarify');
  });

  it('clamps confidence to [0, 1]', () => {
    const dsl = new DecisionStateLayer();
    dsl.ingestIntentDecision({ ...BASE_INTENT, confidence: 1.5, completeness: 1.0, ambiguity_penalty: 0 });
    expect(dsl.state.intent_confidence).toBe(1);
  });
});

describe('DecisionStateLayer.ingestWorkerEvidence', () => {
  it('applies confidence_impact and sets action to review', () => {
    const dsl = new DecisionStateLayer();
    dsl.ingestIntentDecision(BASE_INTENT);
    const evidence: WorkerEvidence[] = [{
      result: { items: [] },
      completed_step: 'food_estimate',
      assumptions: ['medium portion'],
      confidence_impact: -0.05,
    }];
    dsl.ingestWorkerEvidence(evidence);
    expect(dsl.state.recommended_next_action).toBe('review');
    expect(dsl.state.intent_confidence).toBeCloseTo(0.80, 2);
  });

  it('clamps confidence_impact to not go below 0', () => {
    const dsl = new DecisionStateLayer();
    dsl.state.intent_confidence = 0.02;
    dsl.ingestWorkerEvidence([{
      result: { items: [] }, completed_step: 'food_estimate', assumptions: [], confidence_impact: -0.99,
    }]);
    expect(dsl.state.intent_confidence).toBe(0);
  });
});

describe('DecisionStateLayer.ingestReviewResult', () => {
  it('sets approve when reviewer passes', () => {
    const dsl = new DecisionStateLayer();
    const review: ReviewResult = {
      output_quality: 'good', intent_alignment: 'confirmed',
      pass: true, issues: [], retry_hint: null,
    };
    dsl.ingestReviewResult(review);
    expect(dsl.state.recommended_next_action).toBe('approve');
  });

  it('sets reroute when reviewer fails with quality issue', () => {
    const dsl = new DecisionStateLayer();
    const review: ReviewResult = {
      output_quality: 'poor', intent_alignment: 'confirmed',
      pass: false, issues: ['calories suspiciously low'], retry_hint: 'check portion size',
    };
    dsl.ingestReviewResult(review);
    expect(dsl.state.recommended_next_action).toBe('reroute');
  });

  it('sets reroute when reviewer detects intent misalignment', () => {
    const dsl = new DecisionStateLayer();
    const review: ReviewResult = {
      output_quality: 'good', intent_alignment: 'misaligned',
      pass: false, issues: ['answered wrong question'], retry_hint: null,
    };
    dsl.ingestReviewResult(review);
    expect(dsl.state.recommended_next_action).toBe('reroute');
  });
});
