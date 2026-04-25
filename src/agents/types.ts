import type { AICalorieResult } from '../lib/gemini.ts';

export type AgentType = 'food' | 'exercise';

export type IntentType = 'food_logging' | 'exercise_logging' | 'mixed_logging' | 'nutrition_question' | 'unknown';

export type NextAction =
  | 'clarify'
  | 'orchestrate'
  | 'execute'
  | 'review'
  | 'reroute'
  | 'approve'
  | 'stop';

export type DecisionState = {
  current_intent: IntentType | '';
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
  current_intent: IntentType;
  confidence: number;
  completeness: number;
  ambiguity_penalty: number;
  missing_slots: string[];
  next_action: NextAction;
  clarifying_question: string | null;
};

export type IntentAgentInput =
  | { mode: 'initial_discovery'; message: string; history: ChatMessage[]; decisionState: DecisionState }
  | { mode: 'post_worker_checkpoint'; message: string; history: ChatMessage[]; decisionState: DecisionState; workerOutput: AICalorieResult }
  | { mode: 'review_alignment_checkpoint'; message: string; history: ChatMessage[]; decisionState: DecisionState; reviewEvidence: ReviewResult; attempt: number };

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
