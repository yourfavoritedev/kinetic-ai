import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { runOrchestratorAgent } from './orchestrator.ts';
import { createDecisionState } from './decision-state.ts';
import type { IntentType, RiskPolicy } from './types.ts';

vi.mock('@google/generative-ai');

const RISK_POLICY: RiskPolicy = { low_threshold: 0.55, medium_threshold: 0.70, high_threshold: 0.85 };

function mockGeminiText(json: unknown) {
  const text = vi.fn().mockReturnValue(JSON.stringify(json));
  const generateContent = vi.fn().mockResolvedValue({ response: { text } });
  const getGenerativeModel = vi.fn().mockReturnValue({ generateContent });
  vi.mocked(GoogleGenerativeAI).mockImplementation(
    function() { return { getGenerativeModel }; } as unknown as typeof GoogleGenerativeAI,
  );
}

beforeEach(() => vi.clearAllMocks());

describe('runOrchestratorAgent', () => {
  it('routes food_logging to food agent only', async () => {
    mockGeminiText({ agents: ['food'], tasks: { food: 'Estimate calories for a burger', exercise: '' } });
    const ds = { ...createDecisionState(), current_intent: 'food_logging' as IntentType };
    const plan = await runOrchestratorAgent('key', {
      decisionState: ds,
      allowedSkills: ['food', 'exercise'],
      allowedTools: [],
      riskPolicy: RISK_POLICY,
    });
    expect(plan.agents).toEqual(['food']);
    expect(plan.tasks.food).toBe('Estimate calories for a burger');
  });

  it('routes exercise_logging to exercise agent only', async () => {
    mockGeminiText({ agents: ['exercise'], tasks: { food: '', exercise: 'Calculate calories burned for 30 min run' } });
    const ds = { ...createDecisionState(), current_intent: 'exercise_logging' as IntentType };
    const plan = await runOrchestratorAgent('key', {
      decisionState: ds,
      allowedSkills: ['food', 'exercise'],
      allowedTools: [],
      riskPolicy: RISK_POLICY,
    });
    expect(plan.agents).toEqual(['exercise']);
    expect(plan.tasks.exercise).toBe('Calculate calories burned for 30 min run');
  });

  it('routes mixed_logging to both agents', async () => {
    mockGeminiText({
      agents: ['food', 'exercise'],
      tasks: { food: 'Estimate burger calories', exercise: 'Calculate run calories burned' },
    });
    const ds = { ...createDecisionState(), current_intent: 'mixed_logging' as IntentType };
    const plan = await runOrchestratorAgent('key', {
      decisionState: ds,
      allowedSkills: ['food', 'exercise'],
      allowedTools: [],
      riskPolicy: RISK_POLICY,
    });
    expect(plan.agents).toContain('food');
    expect(plan.agents).toContain('exercise');
  });

  it('routes nutrition_question to food agent only', async () => {
    mockGeminiText({ agents: ['food'], tasks: { food: 'Look up nutritional info for the item', exercise: '' } });
    const ds = { ...createDecisionState(), current_intent: 'nutrition_question' as IntentType };
    const plan = await runOrchestratorAgent('key', {
      decisionState: ds,
      allowedSkills: ['food', 'exercise'],
      allowedTools: [],
      riskPolicy: RISK_POLICY,
    });
    expect(plan.agents).toEqual(['food']);
    expect(plan.tasks.food).toBe('Look up nutritional info for the item');
  });
});
