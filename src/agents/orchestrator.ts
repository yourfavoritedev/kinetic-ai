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
    agents: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING, format: 'enum', enum: ['food', 'exercise'] } },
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
  tasks: z.object({
    food: z.string().nullable().transform(v => v ?? ''),
    exercise: z.string().nullable().transform(v => v ?? ''),
  }),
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

--- DECISION STATE ---
${JSON.stringify(input.decisionState)}

--- RISK POLICY ---
${JSON.stringify(input.riskPolicy)}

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
