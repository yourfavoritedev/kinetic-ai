import type { UserProfile } from '../lib/gemini.ts';
import type {
  Session, PipelineResult, OrchestrationPlan, WorkerEvidence, AgentType, NextAction,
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

    const action = dsl.state.recommended_next_action as NextAction;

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
