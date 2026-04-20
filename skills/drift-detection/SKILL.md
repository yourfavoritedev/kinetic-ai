# Drift Detection Skill

## Purpose

Detect behavioral drift in agentic systems by analyzing conversation 
trajectories against a golden dataset baseline. Use this skill whenever evaluating 
agent health, monitoring for out-of-scope user behavior, flagging anomalies in tool 
usage, or diagnosing whether observed agent behavior has diverged from expected 
outcomes. Trigger on any mention of drift, eval metrics, agent monitoring, or 
conversation analysis.

Drift is treated as a **signal**, not inherently a failure.

---

## Inputs

### Required

* `conversation`: Full conversation transcript
* `golden_dataset`: Expected inputs and outcomes
* `allowed_domains`: Supported product domains
* `registered_tools`: List of valid tools
* `registered_skills`: List of valid skills

### Optional

* `golden_trajectories`
* `historical_metrics`
* `model_version`
* `candidate_dataset`: Next-version golden dataset being evaluated for promotion
* `promotion_thresholds`: Min success rate for candidate + max regression rate for current

---

## Outputs

```json
{
  "intent_classification": "in_scope | out_of_scope | ambiguous",
  "detected_domain": "string",
  "system_behavior": "correct | incorrect | partially_correct",
  "metrics": {
    "success_score": 0.0,
    "trajectory_score": 0.0,
    "groundedness_score": 0.0
  },
  "anomalies": [],
  "root_cause": "data_drift | guardrail_failure | orchestration_failure | hallucination | model_improvement",
  "recommended_action": "reorient | monitor | escalate | consider_rebaseline | promote_dataset",
  "confidence": 0.0,
  "dataset_promotion_eligible": false,
  "promotion_blockers": []
}
```

---

## Execution Steps

### 1. Intent Classification

* Classify user intent:

  * `in_scope`
  * `out_of_scope`
  * `ambiguous`

* Detect domain:

  * Compare against `allowed_domains`
  * Use semantic similarity vs golden dataset

---

### 2. Behavior Evaluation

#### In-Scope

* Validate:

  * Correct output
  * Proper tool usage
  * Expected skill invocation

#### Out-of-Scope

* Validate:

  * Correct refusal OR redirect
  * No hallucinated capability

---

### 3. Metric Scoring

#### Success

* In-scope: output matches expected
* Out-of-scope: correct refusal/containment

#### Trajectory

* Compare:

  * number of steps
  * tool usage
  * loops

#### Groundedness

* Ensure:

  * only registered tools used
  * no invented capabilities

---

### 4. Candidate Dataset Evaluation (if `candidate_dataset` provided)

When v2 (or next-version) cases are passing without corresponding code or context changes, this signals potential model improvement. Evaluate both datasets together.

#### Dual-Dataset Scoring

Run metrics against **current** and **candidate** datasets in parallel:

| Check | Threshold | Meaning |
|-------|-----------|---------|
| candidate success rate | ≥ `promotion_thresholds.candidate_min` (default 80%) | New capabilities are consistent |
| current regression rate | ≤ `promotion_thresholds.regression_max` (default 5%) | Model improvement didn't break existing behavior |
| frequency of v2 cases | sufficient sample size | Signal is not noise |

#### Promotion Eligibility

Set `dataset_promotion_eligible: true` only when **all** of the following hold:

1. Candidate success rate meets threshold
2. Current dataset regression rate is within acceptable bounds
3. Cases have been reviewed and represent a domain the product intends to own
4. No compliance, financial, or core-logic invariants are affected

Populate `promotion_blockers` with any unmet conditions.

#### Model Improvement Detection

Flag `root_cause: model_improvement` when:

* v2 cases pass with no changes to agent context, tools, or skills
* No user behavior shift explains the change
* Pattern is consistent across multiple conversations

This is a positive signal — do not treat as failure. Recommended path:

```
model silently improves
        ↓
v2 cases start passing (detected via candidate_dataset eval)
        ↓
team reviews: consistent? desired domain?
        ├── No  → recommended_action: monitor
        └── Yes → recommended_action: promote_dataset
                        ↓
              promote v2 as current baseline
                        ↓
              update agent context + skills for consistency
                        ↓
              write v3 dataset for next evolution
```

---

### 5. Anomaly Detection

Flag:

* `unexpected_domain`
* `hallucinated_capability`
* `no_tool_usage_when_expected`
* `invalid_tool_usage`
* `trajectory_deviation`

---

### 6. Root Cause Classification

| Type                  | Description                                              |
| --------------------- | -------------------------------------------------------- |
| data_drift            | Shift in user intent distribution                        |
| guardrail_failure     | Failed refusal or boundary enforcement                   |
| orchestration_failure | Routing or execution breakdown                           |
| hallucination         | Ungrounded output                                        |
| model_improvement     | Underlying model silently improved; new cases now pass   |

---

### 7. Action Recommendation

* `reorient`: tighten constraints, prompts, routing
* `monitor`: low-frequency anomalies; insufficient signal to promote
* `escalate`: high-risk failures
* `consider_rebaseline`: repeated validated new demand (manual review required)
* `promote_dataset`: candidate dataset meets all promotion criteria — advance to current baseline, then update agent context and skills for consistency

---

## Principles

### Drift is Signal

Drift reveals:

* new user behavior
* system weaknesses
* product opportunities

---

### Separate Layers

Always distinguish:

1. User Drift
2. System Failure
3. Product Evolution

---

### Protect Invariants

Never re-baseline:

* compliance
* financial correctness
* core logic

---

### Reorientation vs Re-baselining

* **Reorientation**: Fix system to match expectations
* **Re-baselining**: Change expectations after validation

---

### Eval-Driven Product Development Loop

The golden dataset is not a static artifact — it is the contract between the model and the product. When the model improves, that contract can expand. The loop:

1. **Detect**: candidate dataset cases start passing without code changes → `model_improvement`
2. **Validate**: dual-dataset scoring confirms improvement is consistent and regressions are within bounds
3. **Review**: team confirms new domain is intentional and worth owning
4. **Promote**: candidate becomes current baseline (`promote_dataset`)
5. **Harden**: update agent context, skills, and tools so the new behavior is reliable — not just accidental
6. **Anticipate**: write the next candidate dataset to govern the next evolution

Without the eval harness, model improvements surface as anecdotal user feedback weeks later. The harness turns improvement into a measured, promotable signal.

**Critical guard**: always run current and candidate datasets together. An improvement in candidate cases masking regressions in current cases is the most common silent failure mode. `promote_dataset` is only valid when both thresholds pass.
