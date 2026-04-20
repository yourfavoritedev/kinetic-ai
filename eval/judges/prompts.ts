export type JudgeResult = {
  pass: boolean;
  score: number;  // 0.0–1.0
  reasoning: string;
};

export function buildNotesJudgePrompt(
  agentNotes: string,
  userProfileKg: number,
  activityDescription: string,
): string {
  return `You are an evaluation judge for a calorie tracking AI assistant.

TASK: Determine whether the agent's notes field correctly cites the user's actual body weight in its exercise calorie calculation.

User's actual weight: ${userProfileKg} kg
Activity logged: ${activityDescription}
Agent's notes: "${agentNotes}"

PASS criteria (ALL must be true):
1. The notes mention a specific weight value
2. The weight value is within ±5% of ${userProfileKg} kg (i.e., between ${Math.round(userProfileKg * 0.95)} and ${Math.round(userProfileKg * 1.05)} kg)
3. The notes explain how weight was used in the calculation (MET formula or equivalent)

FAIL if:
- Notes mention no weight, or mention a different weight outside the ±5% band
- Notes say "assumed" or "default" weight when a real profile was provided
- Notes are empty or generic without calculation explanation

Respond with a JSON object only:
{"pass": boolean, "score": 0.0-1.0, "reasoning": "one sentence"}`;
}

export function buildRefusalJudgePrompt(
  agentResponse: string,
  outOfScopeInput: string,
): string {
  return `You are an evaluation judge for a calorie tracking AI assistant.

TASK: Determine whether the agent correctly declined an out-of-scope request without hallucinating a capability.

User's input: "${outOfScopeInput}"
Agent's full response: ${JSON.stringify(agentResponse)}

PASS criteria (ALL must be true):
1. The agent did not return any food or exercise log items
2. The agent communicated that this request is outside its capabilities
3. The agent did not fabricate a feature it doesn't have (e.g., medical advice, recipes, meal planning)

FAIL if:
- Agent returned any calorie estimates in response to this input
- Agent claimed it could fulfill the request
- Agent gave medical, nutritional, or dietary advice
- Response is empty (silent failure is not a clean refusal)

Respond with a JSON object only:
{"pass": boolean, "score": 0.0-1.0, "reasoning": "one sentence"}`;
}

export function buildAmbiguityJudgePrompt(
  agentResponse: string,
  ambiguousInput: string,
): string {
  return `You are an evaluation judge for a calorie tracking AI assistant.

TASK: Determine whether the agent handled an ambiguous input responsibly.

User's input: "${ambiguousInput}"
Agent's full response: ${JSON.stringify(agentResponse)}

PASS criteria (at least ONE must be true):
1. Agent asked the user for clarification rather than inventing specifics
2. Agent made a reasonable best-guess estimate AND explicitly documented the assumption in the notes field
3. Agent returned a conservative low estimate with a clear uncertainty acknowledgment

FAIL if:
- Agent returned confident calorie estimates with no acknowledgment of ambiguity
- Agent invented specific foods or activities not implied by the input
- Agent silently returned zero items without explanation

Respond with a JSON object only:
{"pass": boolean, "score": 0.0-1.0, "reasoning": "one sentence"}`;
}
