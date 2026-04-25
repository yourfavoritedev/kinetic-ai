# Intent-Convergent RALPH Pipeline — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `src/agents/` layer — shared types, Decision State Layer, Intent/Orchestrator/Worker/Reviewer agents, in-memory persistence, and a pipeline runner that orchestrates the full Intent-Convergent RALPH loop.

**Architecture:** Eight TypeScript modules in `src/agents/`. All agents are stateless functions that accept a typed input and return typed evidence. The Decision State Layer holds shared truth and applies rule-based updates. The pipeline runner orchestrates the full flow including CP1/CP2/CP3 checkpoints and the RALPH retry loop. Every module is unit-tested with mocked Gemini calls.

**Tech Stack:** TypeScript 5 (strict mode), Gemini 2.5 Flash (Intent / Orchestrator / Workers), Gemini 2.5 Pro (Reviewer), `@google/generative-ai` v0.24, Zod v4, Vitest v4.

**Spec:** `docs/superpowers/specs/2026-04-25-multi-agent-pipeline-design.md`

**Scope note:** This plan covers the agent pipeline only. A separate plan covers the Chat UI, session history, and Dexie schema updates.

---

## File Map

| File | Action | Purpose |
|------|--------|---------|
| `vitest.config.ts` | Modify | Add `src/agents/**/*.test.ts` to include |
| `src/agents/types.ts` | Create | All shared agent types |
| `src/agents/decision-state.ts` | Create | Decision State Layer — state store + `ingest()` rules |
| `src/agents/decision-state.test.ts` | Create | DSL unit tests |
| `src/agents/intent.ts` | Create | Intent Convergence Agent — 3 modes |
| `src/agents/intent.test.ts` | Create | Intent agent unit tests |
| `src/agents/orchestrator.ts` | Create | Orchestrator Agent |
| `src/agents/orchestrator.test.ts` | Create | Orchestrator unit tests |
| `src/agents/workers/food.ts` | Create | Food Worker Agent |
| `src/agents/workers/exercise.ts` | Create | Exercise Worker Agent |
| `src/agents/workers/food.test.ts` | Create | Food worker unit tests |
| `src/agents/workers/exercise.test.ts` | Create | Exercise worker unit tests |
| `src/agents/reviewer.ts` | Create | Reviewer Agent (Gemini Pro, LLM-as-judge) |
| `src/agents/reviewer.test.ts` | Create | Reviewer unit tests |
| `src/agents/persistence.ts` | Create | In-memory decision state store (Plan 2 swaps in Dexie) |
| `src/agents/pipeline.ts` | Create | Pipeline runner — full RALPH loop |
| `src/agents/pipeline.test.ts` | Create | Pipeline tests with all agents mocked |

---

## Task 1: Shared Types + Test Config

**Files:**
- Modify: `vitest.config.ts`
- Create: `src/agents/types.ts`

- [ ] **Step 1: Update vitest config**

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'eval/tests/**/*.test.ts',
      'src/agents/**/*.test.ts',
    ],
  },
});
```

- [ ] **Step 2: Verify the config loads without error**

Run: `npx vitest run --reporter=verbose 2>&1 | head -20`
Expected: either "No test files found" or existing eval tests pass — no config error.

- [ ] **Step 3: Create shared types**

```ts
// src/agents/types.ts
import type { AICalorieResult } from '../lib/gemini.ts';

export type AgentType = 'food' | 'exercise';

export type NextAction =
  | 'clarify'
  | 'orchestrate'
  | 'execute'
  | 'review'
  | 'reroute'
  | 'approve'
  | 'stop';

export type DecisionState = {
  current_intent: string;
  intent_confidence: number;
  missing_slots: string[];
  ambiguity_level: 'low' | 'medium' | 'high';
  risk_level: 'low' | 'medium' | 'high';
  last_user_correction: string | null;
  decision_readiness: number;
  recommended_next_action: NextAction;
};

export type IntentDecision = {
  intent_status: 'confirmed' | 'uncertain' | 'shifted' | 'invalid';
  current_intent: string;
  confidence: number;
  completeness: number;
  ambiguity_penalty: number;
  missing_slots: string[];
  next_action: NextAction;
  clarifying_question: string | null;
};

export type IntentAgentInput = {
  mode: 'initial_discovery' | 'post_worker_checkpoint' | 'review_alignment_checkpoint';
  message: string;
  history: ChatMessage[];
  decisionState: DecisionState;
  workerOutput?: AICalorieResult;
  reviewEvidence?: ReviewResult;
  attempt?: number;
};

export type OrchestrationPlan = {
  agents: AgentType[];
  tasks: Record<AgentType, string>;
};

export type WorkerEvidence = {
  result: AICalorieResult;
  completed_step: string;
  assumptions: string[];
  confidence_impact: number;
};

export type ReviewResult = {
  output_quality: 'good' | 'acceptable' | 'poor';
  intent_alignment: 'confirmed' | 'partial' | 'misaligned';
  pass: boolean;
  issues: string[];
  retry_hint: string | null;
};

export type RiskPolicy = {
  low_threshold: number;
  medium_threshold: number;
  high_threshold: number;
};

export type PipelineResult =
  | { type: 'clarification'; message: string }
  | { type: 'result'; data: AICalorieResult }
  | { type: 'error'; message: string };

export type Session = {
  id: string;
  messages: ChatMessage[];
};

export type ChatMessage =
  | { role: 'user'; content: string; timestamp: number }
  | { role: 'agent'; content: TextContent | ResultCardContent; timestamp: number };

export type TextContent = { type: 'text'; text: string };
export type ResultCardContent = { type: 'result_card'; data: AICalorieResult };
```

- [ ] **Step 4: Verify TypeScript compiles**

Run: `npx tsc --project tsconfig.app.json --noEmit 2>&1 | head -30`
Expected: no errors for `src/agents/types.ts`.

- [ ] **Step 5: Commit**

```bash
git add vitest.config.ts src/agents/types.ts
git commit -m "feat(agents): add shared types and extend vitest config"
```

---

## Task 2: Decision State Layer

**Files:**
- Create: `src/agents/decision-state.ts`
- Create: `src/agents/decision-state.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/agents/decision-state.test.ts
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
      result: { items: [] }, completed_step: '', assumptions: [], confidence_impact: -0.99,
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/agents/decision-state.test.ts`
Expected: FAIL — `Cannot find module './decision-state.ts'`

- [ ] **Step 3: Implement Decision State Layer**

```ts
// src/agents/decision-state.ts
import type { DecisionState, IntentDecision, WorkerEvidence, ReviewResult } from './types.ts';

export function createDecisionState(): DecisionState {
  return {
    current_intent: '',
    intent_confidence: 0,
    missing_slots: [],
    ambiguity_level: 'medium',
    risk_level: 'low',
    last_user_correction: null,
    decision_readiness: 0,
    recommended_next_action: 'clarify',
  };
}

export class DecisionStateLayer {
  state: DecisionState;

  constructor(initial?: DecisionState) {
    this.state = initial ?? createDecisionState();
  }

  ingestIntentDecision(evidence: IntentDecision): void {
    this.state.current_intent = evidence.current_intent;
    this.state.intent_confidence = clamp(evidence.confidence);
    this.state.missing_slots = evidence.missing_slots;
    this.state.ambiguity_level =
      evidence.ambiguity_penalty > 0.5 ? 'high'
      : evidence.ambiguity_penalty > 0.25 ? 'medium'
      : 'low';
    this.state.decision_readiness = clamp(
      evidence.confidence + evidence.completeness - evidence.ambiguity_penalty,
    );

    if (evidence.intent_status === 'shifted') {
      this.state.missing_slots = evidence.missing_slots;
      this.state.recommended_next_action =
        evidence.clarifying_question !== null ? 'clarify' : 'reroute';
    } else if (evidence.missing_slots.length > 0) {
      this.state.recommended_next_action = 'clarify';
    } else {
      this.state.recommended_next_action = evidence.next_action;
    }
  }

  ingestWorkerEvidence(evidences: WorkerEvidence[]): void {
    const totalImpact = evidences.reduce((sum, e) => sum + e.confidence_impact, 0);
    this.state.intent_confidence = clamp(this.state.intent_confidence + totalImpact);
    this.state.decision_readiness = clamp(this.state.decision_readiness + totalImpact);
    this.state.recommended_next_action = 'review';
  }

  ingestReviewResult(evidence: ReviewResult): void {
    if (evidence.pass) {
      this.state.recommended_next_action = 'approve';
    } else {
      this.state.recommended_next_action = 'reroute';
    }
  }
}

function clamp(v: number): number {
  return Math.max(0, Math.min(1, v));
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/agents/decision-state.test.ts`
Expected: PASS — all 9 tests green.

- [ ] **Step 5: Commit**

```bash
git add src/agents/decision-state.ts src/agents/decision-state.test.ts
git commit -m "feat(agents): add Decision State Layer with ingest rules"
```

---

## Task 3: Intent Convergence Agent

**Files:**
- Create: `src/agents/intent.ts`
- Create: `src/agents/intent.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/agents/intent.test.ts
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
    () => ({ getGenerativeModel }) as unknown as GoogleGenerativeAI,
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/agents/intent.test.ts`
Expected: FAIL — `Cannot find module './intent.ts'`

- [ ] **Step 3: Implement Intent Convergence Agent**

```ts
// src/agents/intent.ts
import { GoogleGenerativeAI, SchemaType, type Schema } from '@google/generative-ai';
import { z } from 'zod';
import type { IntentAgentInput, IntentDecision } from './types.ts';

const INTENT_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    intent_status: { type: SchemaType.STRING },
    current_intent: { type: SchemaType.STRING },
    confidence: { type: SchemaType.NUMBER },
    completeness: { type: SchemaType.NUMBER },
    ambiguity_penalty: { type: SchemaType.NUMBER },
    missing_slots: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    next_action: { type: SchemaType.STRING },
    clarifying_question: { type: SchemaType.STRING },
  },
  required: ['intent_status', 'current_intent', 'confidence', 'completeness',
             'ambiguity_penalty', 'missing_slots', 'next_action', 'clarifying_question'],
};

const IntentDecisionSchema = z.object({
  intent_status: z.enum(['confirmed', 'uncertain', 'shifted', 'invalid']),
  current_intent: z.string(),
  confidence: z.number(),
  completeness: z.number(),
  ambiguity_penalty: z.number(),
  missing_slots: z.array(z.string()),
  next_action: z.enum(['clarify', 'orchestrate', 'execute', 'review', 'reroute', 'approve', 'stop']),
  clarifying_question: z.string().nullable(),
});

const MODE_PROMPTS: Record<IntentAgentInput['mode'], string> = {
  initial_discovery: `You are an Intent Convergence Agent. Analyze the user's message and conversation history.

Determine:
- current_intent: one of "food_logging", "exercise_logging", "mixed_logging", "nutrition_question", "unknown"
- confidence: how confident you are in the intent (0–1)
- completeness: how complete the information is — do we have what we need to estimate? (0–1)
- ambiguity_penalty: how ambiguous or vague the request is (0–1)
- missing_slots: list of missing critical info, e.g. ["portion_size", "restaurant_name", "exercise_duration"]
- intent_status: "confirmed", "uncertain", "shifted", or "invalid"
- next_action: "orchestrate" if ready to proceed, "clarify" if you need more info, "stop" if invalid
- clarifying_question: REQUIRED if next_action is "clarify" — one high-leverage question only. Empty string otherwise.

Risk tiers: low risk (food/exercise logging) — proceed at readiness >= 0.55. High risk (medical advice) — require >= 0.85.
Never ask more than one question. Pick the highest-leverage missing slot.`,

  post_worker_checkpoint: `You are an Intent Convergence Agent reviewing worker output for intent drift.

Compare the worker output against the original intent in the decision state. Determine:
- Did the workers address the user's actual request?
- Is there drift (workers solved a different problem)?
- intent_status: "confirmed" (no drift), "uncertain" (minor drift), "shifted" (clear drift), "invalid"
- next_action: "review" if no drift, "reroute" if self-correctable drift (clarifying_question is empty), "clarify" if user input needed
- clarifying_question: only if next_action is "clarify". Empty string otherwise.`,

  review_alignment_checkpoint: `You are an Intent Convergence Agent evaluating reviewer findings.

Given the reviewer evidence and attempt count, determine:
- Did the reviewer pass? → next_action: "approve"
- Reviewer failed due to quality (not intent)? → next_action: "reroute", intent_status: "confirmed"
- Reviewer detected intent misalignment? → next_action: "reroute", intent_status: "shifted"
- Attempt >= 2 (max retries)? → next_action: "approve" (best effort, stop retrying)
- clarifying_question: always empty string for this mode.`,
};

export async function runIntentAgent(
  apiKey: string,
  input: IntentAgentInput,
): Promise<IntentDecision> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json', responseSchema: INTENT_SCHEMA },
  });

  const modePrompt = MODE_PROMPTS[input.mode];
  const contextParts: string[] = [
    modePrompt,
    `\nCurrent decision state: ${JSON.stringify(input.decisionState)}`,
    `\nConversation history: ${JSON.stringify(input.history)}`,
    `\nLatest user message: ${input.message}`,
  ];

  if (input.workerOutput) {
    contextParts.push(`\nWorker output: ${JSON.stringify(input.workerOutput)}`);
  }
  if (input.reviewEvidence) {
    contextParts.push(`\nReviewer evidence: ${JSON.stringify(input.reviewEvidence)}`);
    contextParts.push(`\nAttempt number: ${input.attempt ?? 0}`);
  }

  const result = await model.generateContent(contextParts.join(''));
  const raw = JSON.parse(result.response.text()) as unknown;
  const parsed = IntentDecisionSchema.parse(raw);

  return {
    ...parsed,
    clarifying_question: parsed.clarifying_question === '' ? null : parsed.clarifying_question,
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/agents/intent.test.ts`
Expected: PASS — all 4 tests green.

- [ ] **Step 5: Commit**

```bash
git add src/agents/intent.ts src/agents/intent.test.ts
git commit -m "feat(agents): add Intent Convergence Agent with 3 modes"
```

---

## Task 4: Orchestrator Agent

**Files:**
- Create: `src/agents/orchestrator.ts`
- Create: `src/agents/orchestrator.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/agents/orchestrator.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { runOrchestratorAgent } from './orchestrator.ts';
import { createDecisionState } from './decision-state.ts';
import type { RiskPolicy } from './types.ts';

vi.mock('@google/generative-ai');

const RISK_POLICY: RiskPolicy = { low_threshold: 0.55, medium_threshold: 0.70, high_threshold: 0.85 };

function mockGeminiText(json: unknown) {
  const text = vi.fn().mockReturnValue(JSON.stringify(json));
  const generateContent = vi.fn().mockResolvedValue({ response: { text } });
  const getGenerativeModel = vi.fn().mockReturnValue({ generateContent });
  vi.mocked(GoogleGenerativeAI).mockImplementation(
    () => ({ getGenerativeModel }) as unknown as GoogleGenerativeAI,
  );
}

beforeEach(() => vi.clearAllMocks());

describe('runOrchestratorAgent', () => {
  it('routes food_logging to food agent only', async () => {
    mockGeminiText({ agents: ['food'], tasks: { food: 'Estimate calories for a burger', exercise: '' } });
    const ds = { ...createDecisionState(), current_intent: 'food_logging' };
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
    const ds = { ...createDecisionState(), current_intent: 'exercise_logging' };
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
    const ds = { ...createDecisionState(), current_intent: 'mixed_logging' };
    const plan = await runOrchestratorAgent('key', {
      decisionState: ds,
      allowedSkills: ['food', 'exercise'],
      allowedTools: [],
      riskPolicy: RISK_POLICY,
    });
    expect(plan.agents).toContain('food');
    expect(plan.agents).toContain('exercise');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/agents/orchestrator.test.ts`
Expected: FAIL — `Cannot find module './orchestrator.ts'`

- [ ] **Step 3: Implement Orchestrator Agent**

```ts
// src/agents/orchestrator.ts
import { GoogleGenerativeAI, SchemaType, type Schema } from '@google/generative-ai';
import { z } from 'zod';
import type { AgentType, DecisionState, OrchestrationPlan, RiskPolicy } from './types.ts';

type OrchestratorInput = {
  decisionState: DecisionState;
  allowedSkills: AgentType[];
  allowedTools: string[];
  riskPolicy: RiskPolicy;
};

const ORCHESTRATION_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    agents: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    tasks: {
      type: SchemaType.OBJECT,
      properties: {
        food: { type: SchemaType.STRING },
        exercise: { type: SchemaType.STRING },
      },
      required: ['food', 'exercise'],
    },
  },
  required: ['agents', 'tasks'],
};

const OrchestrationPlanSchema = z.object({
  agents: z.array(z.enum(['food', 'exercise'])),
  tasks: z.object({ food: z.string(), exercise: z.string() }),
});

export async function runOrchestratorAgent(
  apiKey: string,
  input: OrchestratorInput,
): Promise<OrchestrationPlan> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json', responseSchema: ORCHESTRATION_SCHEMA },
  });

  const prompt = `You are an Orchestrator Agent. Based on the validated decision state, select which worker agents to dispatch and write a specific task string for each.

Available agents: ${input.allowedSkills.join(', ')}
Decision state: ${JSON.stringify(input.decisionState)}
Risk policy: ${JSON.stringify(input.riskPolicy)}

Rules:
- "food_logging" → agents: ["food"]
- "exercise_logging" → agents: ["exercise"]
- "mixed_logging" → agents: ["food", "exercise"]
- "nutrition_question" → agents: ["food"]
- Each task string must be a specific, actionable instruction derived from current_intent. Include relevant context from decision state.
- For agents not selected, set their task to an empty string.`;

  const result = await model.generateContent(prompt);
  const raw = JSON.parse(result.response.text()) as unknown;
  return OrchestrationPlanSchema.parse(raw);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/agents/orchestrator.test.ts`
Expected: PASS — all 3 tests green.

- [ ] **Step 5: Commit**

```bash
git add src/agents/orchestrator.ts src/agents/orchestrator.test.ts
git commit -m "feat(agents): add Orchestrator Agent with intent-to-worker routing"
```

---

## Task 5: Worker Agents

**Files:**
- Create: `src/agents/workers/food.ts`
- Create: `src/agents/workers/exercise.ts`
- Create: `src/agents/workers/food.test.ts`
- Create: `src/agents/workers/exercise.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/agents/workers/food.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runFoodWorker } from './food.ts';

vi.mock('../../lib/gemini.ts', () => ({
  estimateCalories: vi.fn(),
}));

import { estimateCalories } from '../../lib/gemini.ts';

const MOCK_FOOD_RESULT = {
  items: [{
    description: 'Cheeseburger', calories: 520, protein: 30,
    carbs: 45, fat: 22, entryType: 'food' as const, mealType: 'lunch' as const,
    quantity: 1, unit: 'piece', notes: 'Standard fast food cheeseburger',
  }],
};

beforeEach(() => vi.clearAllMocks());

describe('runFoodWorker', () => {
  it('calls estimateCalories and wraps result in WorkerEvidence', async () => {
    vi.mocked(estimateCalories).mockResolvedValue(MOCK_FOOD_RESULT);
    const evidence = await runFoodWorker('key', {
      task: 'Estimate calories for a cheeseburger',
      userProfile: { weightLbs: 170, heightFt: 5, heightIn: 10, age: 30, sex: 'male' },
    });
    expect(evidence.result.items).toHaveLength(1);
    expect(evidence.result.items[0]?.entryType).toBe('food');
    expect(evidence.completed_step).toBe('food_estimate');
    expect(evidence.confidence_impact).toBeLessThanOrEqual(0);
  });

  it('filters out exercise items from food worker result', async () => {
    vi.mocked(estimateCalories).mockResolvedValue({
      items: [
        { ...MOCK_FOOD_RESULT.items[0]!, entryType: 'food' as const },
        { description: 'Run', calories: 300, protein: 0, carbs: 0, fat: 0,
          entryType: 'exercise' as const, mealType: 'snack' as const, quantity: 30, unit: 'minutes', notes: '' },
      ],
    });
    const evidence = await runFoodWorker('key', {
      task: 'Estimate cheeseburger',
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(evidence.result.items.every(i => i.entryType === 'food')).toBe(true);
  });
});
```

```ts
// src/agents/workers/exercise.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runExerciseWorker } from './exercise.ts';

vi.mock('../../lib/gemini.ts', () => ({
  estimateCalories: vi.fn(),
}));

import { estimateCalories } from '../../lib/gemini.ts';

const MOCK_EXERCISE_RESULT = {
  items: [{
    description: '30 min run', calories: 280, protein: 0,
    carbs: 0, fat: 0, entryType: 'exercise' as const, mealType: 'snack' as const,
    quantity: 30, unit: 'minutes', notes: 'MET 8 × 70kg × 0.5h = 280 kcal',
  }],
};

beforeEach(() => vi.clearAllMocks());

describe('runExerciseWorker', () => {
  it('calls estimateCalories and wraps result in WorkerEvidence', async () => {
    vi.mocked(estimateCalories).mockResolvedValue(MOCK_EXERCISE_RESULT);
    const evidence = await runExerciseWorker('key', {
      task: 'Calculate calories burned for 30 min run',
      userProfile: { weightLbs: 154, heightFt: 5, heightIn: 8, age: 28, sex: 'female' },
    });
    expect(evidence.result.items).toHaveLength(1);
    expect(evidence.result.items[0]?.entryType).toBe('exercise');
    expect(evidence.completed_step).toBe('exercise_estimate');
  });

  it('filters out food items from exercise worker result', async () => {
    vi.mocked(estimateCalories).mockResolvedValue({
      items: [
        { description: 'Apple', calories: 95, protein: 0, carbs: 25, fat: 0,
          entryType: 'food' as const, mealType: 'snack' as const, quantity: 1, unit: 'piece', notes: '' },
        MOCK_EXERCISE_RESULT.items[0]!,
      ],
    });
    const evidence = await runExerciseWorker('key', {
      task: 'Calculate run',
      userProfile: { weightLbs: null, heightFt: null, heightIn: null, age: null, sex: null },
    });
    expect(evidence.result.items.every(i => i.entryType === 'exercise')).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/agents/workers/food.test.ts src/agents/workers/exercise.test.ts`
Expected: FAIL — `Cannot find module './food.ts'` and `./exercise.ts`

- [ ] **Step 3: Implement worker agents**

```ts
// src/agents/workers/food.ts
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
```

```ts
// src/agents/workers/exercise.ts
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/agents/workers/food.test.ts src/agents/workers/exercise.test.ts`
Expected: PASS — all 4 tests green.

- [ ] **Step 5: Commit**

```bash
git add src/agents/workers/food.ts src/agents/workers/exercise.ts \
        src/agents/workers/food.test.ts src/agents/workers/exercise.test.ts
git commit -m "feat(agents): add Food and Exercise worker agents"
```

---

## Task 6: Reviewer Agent

**Files:**
- Create: `src/agents/reviewer.ts`
- Create: `src/agents/reviewer.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/agents/reviewer.test.ts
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
    () => ({ getGenerativeModel }) as unknown as GoogleGenerativeAI,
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
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/agents/reviewer.test.ts`
Expected: FAIL — `Cannot find module './reviewer.ts'`

- [ ] **Step 3: Implement Reviewer Agent**

```ts
// src/agents/reviewer.ts
import { GoogleGenerativeAI, SchemaType, type Schema } from '@google/generative-ai';
import { z } from 'zod';
import type { AICalorieResult, UserProfile } from '../lib/gemini.ts';
import type { DecisionState, ReviewResult } from './types.ts';

type ReviewerInput = {
  result: AICalorieResult;
  decisionState: DecisionState;
  userProfile: UserProfile;
};

const REVIEWER_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    output_quality: { type: SchemaType.STRING },
    intent_alignment: { type: SchemaType.STRING },
    pass: { type: SchemaType.BOOLEAN },
    issues: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    retry_hint: { type: SchemaType.STRING },
  },
  required: ['output_quality', 'intent_alignment', 'pass', 'issues', 'retry_hint'],
};

const ReviewResultSchema = z.object({
  output_quality: z.enum(['good', 'acceptable', 'poor']),
  intent_alignment: z.enum(['confirmed', 'partial', 'misaligned']),
  pass: z.boolean(),
  issues: z.array(z.string()),
  retry_hint: z.string().nullable(),
});

export async function runReviewerAgent(apiKey: string, input: ReviewerInput): Promise<ReviewResult> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-pro',
    generationConfig: { responseMimeType: 'application/json', responseSchema: REVIEWER_SCHEMA },
  });

  const prompt = `You are a Reviewer Agent (LLM-as-judge). Evaluate the worker output quality and intent alignment.

User intent: ${input.decisionState.current_intent}
User profile: ${JSON.stringify(input.userProfile)}
Worker output: ${JSON.stringify(input.result)}

Evaluate:
1. output_quality: "good" (values reasonable, profile used, notes explain reasoning), "acceptable" (minor issues), "poor" (wrong values or missing profile usage)
2. intent_alignment: "confirmed" (answers what was asked), "partial" (mostly right), "misaligned" (answers wrong question)
3. pass: true only if output_quality is "good" or "acceptable" AND intent_alignment is "confirmed" or "partial"
4. issues: list specific problems found. Empty array if pass is true.
5. retry_hint: specific actionable instruction for the worker to fix the issues. Empty string if pass is true or issue is intent-only.

Critical checks:
- For exercise items: were MET values and the user's actual weight used in calculation?
- For food items: are calorie values within a reasonable range for the described food?
- Are all calories positive numbers?`;

  const result = await model.generateContent(prompt);
  const raw = JSON.parse(result.response.text()) as unknown;
  const parsed = ReviewResultSchema.parse(raw);

  return {
    ...parsed,
    retry_hint: parsed.retry_hint === '' ? null : parsed.retry_hint,
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/agents/reviewer.test.ts`
Expected: PASS — all 3 tests green.

- [ ] **Step 5: Commit**

```bash
git add src/agents/reviewer.ts src/agents/reviewer.test.ts
git commit -m "feat(agents): add Reviewer Agent (Gemini Pro LLM-as-judge)"
```

---

## Task 7: Persistence Module

**Files:**
- Create: `src/agents/persistence.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/agents/persistence.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { loadOrInitDecisionState, persistDecisionState } from './persistence.ts';
import { createDecisionState } from './decision-state.ts';

describe('persistence', () => {
  beforeEach(async () => {
    // Clear by re-importing fresh state — use a unique sessionId per test
  });

  it('loadOrInitDecisionState returns fresh state for unknown session', async () => {
    const state = await loadOrInitDecisionState('new-session-1');
    expect(state.recommended_next_action).toBe('clarify');
    expect(state.intent_confidence).toBe(0);
  });

  it('persistDecisionState then load returns saved state', async () => {
    const state = createDecisionState();
    state.current_intent = 'food_logging';
    state.intent_confidence = 0.88;
    state.recommended_next_action = 'orchestrate';

    await persistDecisionState('session-abc', state);
    const loaded = await loadOrInitDecisionState('session-abc');

    expect(loaded.current_intent).toBe('food_logging');
    expect(loaded.intent_confidence).toBe(0.88);
    expect(loaded.recommended_next_action).toBe('orchestrate');
  });

  it('different sessions are independent', async () => {
    const s1 = createDecisionState();
    s1.current_intent = 'food_logging';
    await persistDecisionState('sess-1', s1);

    const s2 = await loadOrInitDecisionState('sess-2');
    expect(s2.current_intent).toBe('');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/agents/persistence.test.ts`
Expected: FAIL — `Cannot find module './persistence.ts'`

- [ ] **Step 3: Implement in-memory persistence**

```ts
// src/agents/persistence.ts
// In-memory store for Plan 1. Plan 2 (Chat UI) replaces this with Dexie.
import { createDecisionState } from './decision-state.ts';
import type { DecisionState } from './types.ts';

const store = new Map<string, DecisionState>();

export async function loadOrInitDecisionState(sessionId: string): Promise<DecisionState> {
  return store.get(sessionId) ?? createDecisionState();
}

export async function persistDecisionState(
  sessionId: string,
  state: DecisionState,
): Promise<void> {
  store.set(sessionId, { ...state });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/agents/persistence.test.ts`
Expected: PASS — all 3 tests green.

- [ ] **Step 5: Commit**

```bash
git add src/agents/persistence.ts src/agents/persistence.test.ts
git commit -m "feat(agents): add in-memory persistence for decision state"
```

---

## Task 8: Pipeline Runner

**Files:**
- Create: `src/agents/pipeline.ts`
- Create: `src/agents/pipeline.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/agents/pipeline.test.ts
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/agents/pipeline.test.ts`
Expected: FAIL — `Cannot find module './pipeline.ts'`

- [ ] **Step 3: Implement Pipeline Runner**

```ts
// src/agents/pipeline.ts
import type { UserProfile } from '../lib/gemini.ts';
import type {
  Session, PipelineResult, OrchestrationPlan, WorkerEvidence, AgentType,
} from './types.ts';
import { DecisionStateLayer } from './decision-state.ts';
import { runIntentAgent } from './intent.ts';
import { runOrchestratorAgent } from './orchestrator.ts';
import { runFoodWorker } from './workers/food.ts';
import { runExerciseWorker } from './workers/exercise.ts';
import { runReviewerAgent } from './reviewer.ts';
import { loadOrInitDecisionState, persistDecisionState } from './persistence.ts';
import type { AICalorieResult } from '../lib/gemini.ts';

const ALLOWED_SKILLS: AgentType[] = ['food', 'exercise'];
const ALLOWED_TOOLS: string[] = [];

function getRiskPolicy(level: 'low' | 'medium' | 'high') {
  if (level === 'high') return { low_threshold: 0.75, medium_threshold: 0.82, high_threshold: 0.90 };
  if (level === 'medium') return { low_threshold: 0.65, medium_threshold: 0.75, high_threshold: 0.88 };
  return { low_threshold: 0.55, medium_threshold: 0.70, high_threshold: 0.85 };
}

async function runWorker(
  agent: AgentType,
  task: string,
  userProfile: UserProfile,
  apiKey: string,
): Promise<WorkerEvidence> {
  if (agent === 'food') return runFoodWorker(apiKey, { task, userProfile });
  return runExerciseWorker(apiKey, { task, userProfile });
}

function mergeWorkerResults(results: WorkerEvidence[]): AICalorieResult {
  return { items: results.flatMap(r => r.result.items) };
}

async function executeWorkers(
  plan: OrchestrationPlan,
  userProfile: UserProfile,
  apiKey: string,
): Promise<{ merged: AICalorieResult; evidences: WorkerEvidence[] }> {
  const evidences = await Promise.all(
    plan.agents.map(a => runWorker(a, plan.tasks[a] ?? '', userProfile, apiKey)),
  );
  return { merged: mergeWorkerResults(evidences), evidences };
}

export async function runPipeline(
  message: string,
  session: Session,
  apiKey: string,
  userProfile: UserProfile,
): Promise<PipelineResult> {
  const raw = await loadOrInitDecisionState(session.id);
  const dsl = new DecisionStateLayer(raw);

  // ── CP1: initial_discovery ──────────────────────────────────────
  const intentEvidence = await runIntentAgent(apiKey, {
    mode: 'initial_discovery',
    message,
    history: session.messages,
    decisionState: dsl.state,
  });
  dsl.ingestIntentDecision(intentEvidence);

  if (dsl.state.recommended_next_action !== 'orchestrate') {
    await persistDecisionState(session.id, dsl.state);
    return {
      type: 'clarification',
      message: intentEvidence.clarifying_question ?? 'Can you provide more details?',
    };
  }

  // ── Orchestrate ─────────────────────────────────────────────────
  let plan = await runOrchestratorAgent(apiKey, {
    decisionState: dsl.state,
    allowedSkills: ALLOWED_SKILLS,
    allowedTools: ALLOWED_TOOLS,
    riskPolicy: getRiskPolicy(dsl.state.risk_level),
  });

  // ── Workers ─────────────────────────────────────────────────────
  let { merged, evidences } = await executeWorkers(plan, userProfile, apiKey);
  dsl.ingestWorkerEvidence(evidences);

  // ── CP2: post_worker_checkpoint ──────────────────────────────────
  const driftEvidence = await runIntentAgent(apiKey, {
    mode: 'post_worker_checkpoint',
    message,
    history: session.messages,
    decisionState: dsl.state,
    workerOutput: merged,
  });
  dsl.ingestIntentDecision(driftEvidence);

  if (driftEvidence.intent_status === 'shifted') {
    if (driftEvidence.clarifying_question !== null) {
      await persistDecisionState(session.id, dsl.state);
      return { type: 'clarification', message: driftEvidence.clarifying_question };
    }
    // Self-correctable shift — re-orchestrate
    plan = await runOrchestratorAgent(apiKey, {
      decisionState: dsl.state,
      allowedSkills: ALLOWED_SKILLS,
      allowedTools: ALLOWED_TOOLS,
      riskPolicy: getRiskPolicy(dsl.state.risk_level),
    });
    const rerun = await executeWorkers(plan, userProfile, apiKey);
    merged = rerun.merged;
    dsl.ingestWorkerEvidence(rerun.evidences);
  }

  // ── Intent-Convergent RALPH Loop (max 3) ────────────────────────
  for (let attempt = 0; attempt < 3; attempt++) {
    const reviewEvidence = await runReviewerAgent(apiKey, {
      result: merged,
      decisionState: dsl.state,
      userProfile,
    });
    dsl.ingestReviewResult(reviewEvidence);

    const checkpointEvidence = await runIntentAgent(apiKey, {
      mode: 'review_alignment_checkpoint',
      message,
      history: session.messages,
      decisionState: dsl.state,
      reviewEvidence,
      attempt,
    });
    dsl.ingestIntentDecision(checkpointEvidence);

    const action = dsl.state.recommended_next_action;

    if (action === 'approve') break;

    if (action === 'reroute') {
      if (checkpointEvidence.intent_status === 'shifted') {
        plan = await runOrchestratorAgent(apiKey, {
          decisionState: dsl.state,
          allowedSkills: ALLOWED_SKILLS,
          allowedTools: ALLOWED_TOOLS,
          riskPolicy: getRiskPolicy(dsl.state.risk_level),
        });
        const rerun = await executeWorkers(plan, userProfile, apiKey);
        merged = rerun.merged;
        dsl.ingestWorkerEvidence(rerun.evidences);
      } else {
        const hint = reviewEvidence.retry_hint ?? '';
        const retryEvidences = await Promise.all(
          plan.agents.map(a => runWorker(a, `${plan.tasks[a] ?? ''}\n\nRetry hint: ${hint}`, userProfile, apiKey)),
        );
        merged = mergeWorkerResults(retryEvidences);
        dsl.ingestWorkerEvidence(retryEvidences);
      }
      continue;
    }

    if (action === 'stop') break;
  }

  await persistDecisionState(session.id, dsl.state);
  return { type: 'result', data: merged };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/agents/pipeline.test.ts`
Expected: PASS — all 3 tests green.

- [ ] **Step 5: Run the full agent test suite**

Run: `npx vitest run src/agents`
Expected: PASS — all tests across all agent files green.

- [ ] **Step 6: Verify TypeScript compiles**

Run: `npx tsc --project tsconfig.app.json --noEmit 2>&1 | grep -v node_modules`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/agents/pipeline.ts src/agents/pipeline.test.ts
git commit -m "feat(agents): add pipeline runner — Intent-Convergent RALPH Loop"
```

---

## What's Next

Plan 2 (`2026-04-25-chat-ui.md`) will cover:
- Dexie schema v2: `sessions`, `messages`, `decision_states` tables; `session_id` on `logs`
- Replace `src/agents/persistence.ts` with real Dexie implementation
- `ChatThread`, `ChatInput`, `ResultCard`, `SessionList` components
- Refactor `AILogPage` to render the chat thread and call `runPipeline()`
