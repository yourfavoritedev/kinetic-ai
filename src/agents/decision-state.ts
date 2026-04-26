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
    this.state.current_intent = evidence.intent_status === 'invalid' ? '' : evidence.current_intent;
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
    // Apply confidence impact to decision readiness as well: poor worker output reduces pipeline readiness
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
