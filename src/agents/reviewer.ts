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
    output_quality: { type: SchemaType.STRING, format: 'enum', enum: ['good', 'acceptable', 'poor'] },
    intent_alignment: { type: SchemaType.STRING, format: 'enum', enum: ['confirmed', 'partial', 'misaligned'] },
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

--- USER INTENT ---
${input.decisionState.current_intent}

--- USER PROFILE ---
${JSON.stringify(input.userProfile)}

--- WORKER OUTPUT ---
${JSON.stringify(input.result)}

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

  // Recompute pass deterministically from enum fields rather than trusting the LLM's
  // pass value directly — prevents the model from returning pass:true with poor quality.
  const derivedPass =
    (parsed.output_quality === 'good' || parsed.output_quality === 'acceptable') &&
    (parsed.intent_alignment === 'confirmed' || parsed.intent_alignment === 'partial');

  return {
    ...parsed,
    pass: derivedPass,
    retry_hint: parsed.retry_hint === '' ? null : parsed.retry_hint,
  };
}
