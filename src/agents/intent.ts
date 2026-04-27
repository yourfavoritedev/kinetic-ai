import { GoogleGenerativeAI, SchemaType, type Schema } from '@google/generative-ai';
import { z } from 'zod';
import type { IntentAgentInput, IntentDecision } from './types.ts';

const INTENT_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    intent_status: { type: SchemaType.STRING, format: 'enum', enum: ['confirmed', 'uncertain', 'shifted', 'invalid'] },
    current_intent: { type: SchemaType.STRING, format: 'enum', enum: ['food_logging', 'exercise_logging', 'mixed_logging', 'nutrition_question', 'unknown'] },
    confidence: { type: SchemaType.NUMBER },
    completeness: { type: SchemaType.NUMBER },
    ambiguity_penalty: { type: SchemaType.NUMBER },
    missing_slots: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    next_action: { type: SchemaType.STRING, format: 'enum', enum: ['clarify', 'orchestrate', 'execute', 'review', 'reroute', 'approve', 'stop'] },
    clarifying_question: { type: SchemaType.STRING },
  },
  required: ['intent_status', 'current_intent', 'confidence', 'completeness',
             'ambiguity_penalty', 'missing_slots', 'next_action', 'clarifying_question'],
};

const IntentDecisionSchema = z.object({
  intent_status: z.enum(['confirmed', 'uncertain', 'shifted', 'invalid']),
  current_intent: z.enum(['food_logging', 'exercise_logging', 'mixed_logging', 'nutrition_question', 'unknown']),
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
    '\n\n--- DECISION STATE ---\n' + JSON.stringify(input.decisionState),
    '\n\n--- CONVERSATION HISTORY ---\n' + JSON.stringify(input.history),
    '\n\n--- LATEST USER MESSAGE ---\n' + input.message,
  ];

  if (input.mode === 'post_worker_checkpoint') {
    contextParts.push('\n\n--- WORKER OUTPUT ---\n' + JSON.stringify(input.workerOutput));
  }
  if (input.mode === 'review_alignment_checkpoint') {
    contextParts.push('\n\n--- REVIEWER EVIDENCE ---\n' + JSON.stringify(input.reviewEvidence));
    contextParts.push('\n\n--- ATTEMPT NUMBER ---\n' + String(input.attempt));
  }

  const result = await model.generateContent(contextParts.join(''));
  const raw = JSON.parse(result.response.text()) as unknown;
  const parsed = IntentDecisionSchema.parse(raw);

  return {
    ...parsed,
    clarifying_question: parsed.clarifying_question === '' ? null : parsed.clarifying_question,
  };
}
