# Multi-Agent Pipeline Design — Intent-Convergent RALPH Loop

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the single `estimateCalories()` call with a multi-agent pipeline that continuously reduces ambiguity, routes to the right worker agents, reviews output quality, and surfaces results inside a persistent chat thread.

**Architecture:** Intent Convergence Agent → Decision State Layer → Orchestrator → Worker Agents (parallel) → Reviewer → Intent Checkpoint → Decision State Layer → Approve / Clarify / Reroute / Stop. The Decision State Layer is the single source of truth — all agents produce evidence that feeds into it; rule-based logic applies updates. No agent has a private local understanding of intent.

**Pattern name:** Intent-Convergent RALPH Loop — the system is not only asking "Was the work good?" but also "Was this work still aligned to the user's validated intent?"

**Tech Stack:** Gemini 2.5 Flash (Intent, Orchestrator, Workers), Gemini 2.5 Pro (Reviewer), Google Generative AI SDK, Dexie (IndexedDB), React, TypeScript.

---

## 1. Design Principles

- **Agents produce evidence, not decisions.** Each agent returns a structured JSON object. The Decision State Layer applies rule-based logic to update shared state.
- **LLM proposes → rules validate → state updates.** No LLM freely rewrites state.
- **One shared truth.** Every agent reads from the Decision State Layer. Drift is prevented because no agent can act on a stale or local version of intent.
- **Intent is tracked continuously.** The Intent Convergence Agent runs in three explicit modes — initial discovery, post-worker checkpoint, and review alignment checkpoint — not just once at the start.
- **Quality + intent loop.** Each RALPH iteration checks both output quality (Reviewer) and intent alignment (Intent Checkpoint). A technically correct answer to the wrong question is still a failure.
- **Persist before every return.** Decision state is persisted before any early return, not only at pipeline end, so clarification evidence is never lost.

---

## 2. Agent Contracts

### 2.1 Intent Convergence Agent
**File:** `src/agents/intent.ts`
**Model:** Gemini 2.5 Flash

**Input:**
```ts
{
  mode: 'initial_discovery' | 'post_worker_checkpoint' | 'review_alignment_checkpoint';
  message: string;
  history: ChatMessage[];
  userProfile: UserProfile;
  decisionState: DecisionState;
  workerOutput?: AICalorieResult;   // provided in 'post_worker_checkpoint' and 'review_alignment_checkpoint'
  reviewEvidence?: ReviewResult;    // provided in 'review_alignment_checkpoint'
  attempt?: number;                  // provided in 'review_alignment_checkpoint'
}
```

The `mode` field changes the agent's system prompt focus:
- `'initial_discovery'` — assess intent from scratch, identify missing slots, determine readiness
- `'post_worker_checkpoint'` — compare worker output against validated intent, detect drift
- `'review_alignment_checkpoint'` — evaluate whether reviewer evidence warrants approve, retry, or reroute

**Output — IntentDecision:**
```ts
{
  intent_status: 'confirmed' | 'uncertain' | 'shifted' | 'invalid';
  current_intent: string;
  confidence: number;          // 0–1
  completeness: number;        // 0–1
  ambiguity_penalty: number;   // 0–1
  missing_slots: string[];
  next_action: NextAction;
  clarifying_question: string | null;
}
```

**Called at three checkpoints:**
- **CP1** (`initial_discovery`): assesses initial readiness from user message
- **CP2** (`post_worker_checkpoint`): detects intent drift against worker output
- **CP3** (`review_alignment_checkpoint`): evaluates whether reviewer evidence warrants retry, reroute, or approval

**Readiness model:**
```
intent_readiness = confidence + completeness − ambiguity_penalty
```

**Risk tiers:**
| Tier | Threshold | Behavior |
|------|-----------|----------|
| Low | 0.55–0.65 | Proceed, make assumptions explicit |
| Medium | 0.70–0.80 | Confirm key inputs, optional clarification |
| High | 0.85–0.90+ | Require explicit confirmation before proceeding |

**Hard gates (override readiness score):**
- `missing_slots.length > 0` → block regardless of score
- `risk_tier === 'high'` → require confirmation regardless of score

---

### 2.2 Orchestrator Agent
**File:** `src/agents/orchestrator.ts`
**Model:** Gemini 2.5 Flash

**Input:**
```ts
{
  decisionState: DecisionState;
  allowedSkills: AgentType[];     // extensible registry of available workers
  allowedTools: string[];         // e.g. ['barcode_lookup', 'food_database']
  riskPolicy: RiskPolicy;         // thresholds derived from decisionState.risk_level
}
```

The orchestrator acts on validated decision state, not conversation history directly. It reads `decisionState.current_intent`, `decisionState.risk_level`, and `decisionState.decision_readiness` to determine routing. `allowedSkills` prevents it from hallucinating agents that don't exist.

**Output — OrchestrationPlan:**
```ts
{
  agents: AgentType[];                      // e.g. ['food', 'exercise']
  tasks: Record<AgentType, string>;         // per-agent task description
}

type AgentType = 'food' | 'exercise';       // extensible
```

Workers are run in parallel via `Promise.all` when multiple are selected.

---

### 2.3 Worker Agents
**Files:** `src/agents/workers/food.ts`, `src/agents/workers/exercise.ts`
**Model:** Gemini 2.5 Flash

**Input:**
```ts
{
  task: string;           // from orchestrator
  userProfile: UserProfile;
}
```

**Output — WorkerEvidence:**
```ts
{
  result: AICalorieResult;         // existing type, unchanged
  completed_step: string;
  assumptions: string[];
  confidence_impact: number;       // negative delta applied to DSM
}
```

- Food worker produces items with `entryType: 'food'`
- Exercise worker produces items with `entryType: 'exercise'`
- Multiple workers run in parallel; results are merged before review
- `confidence_impact` feeds into Decision State Layer to adjust `decision_readiness`

---

### 2.4 Reviewer Agent
**File:** `src/agents/reviewer.ts`
**Model:** Gemini 2.5 Pro (LLM-as-judge)

**Input:**
```ts
{
  result: AICalorieResult;
  decisionState: DecisionState;
  userProfile: UserProfile;
}
```

**Output — ReviewResult:**
```ts
{
  output_quality: 'good' | 'acceptable' | 'poor';
  intent_alignment: 'confirmed' | 'partial' | 'misaligned';
  pass: boolean;
  issues: string[];
  retry_hint: string | null;   // specific guidance for worker retry
}
```

Checks: profile data usage, invariants (positive calories, correct entryType), value ranges, intent alignment against `decisionState.current_intent`.

---

## 3. Decision State Layer

**File:** `src/agents/decision-state.ts`

The Decision State Layer is a deterministic state store. It is not an LLM. It holds the single shared truth about the current pipeline run and is passed into every agent call. Naming avoids "manager" to make clear there is no autonomous worker here — it is a stateful control layer.

**State object:**
```ts
type DecisionState = {
  current_intent: string;
  intent_confidence: number;
  missing_slots: string[];
  ambiguity_level: 'low' | 'medium' | 'high';
  risk_level: 'low' | 'medium' | 'high';
  last_user_correction: string | null;
  decision_readiness: number;
  recommended_next_action: NextAction;
}

type NextAction =
  | 'clarify'       // agent needs user input before proceeding
  | 'orchestrate'   // ready to route to workers
  | 'execute'       // workers running
  | 'review'        // workers done, entering RALPH loop
  | 'reroute'       // re-orchestrate (intent shift) or retry (quality fix)
  | 'approve'       // reviewer passed, pipeline complete
  | 'stop';         // max retries hit or unrecoverable state
```

**Update pattern — LLM proposes → rules validate → state updates:**

```
intentAgent.run() → IntentDecision evidence
  → decisionState.ingest(evidence):
      bounds-check confidence to [0, 1]
      if intent_status === 'shifted' AND clarifying_question !== null
        → reset missing_slots, set recommended_next_action: 'clarify'
      if intent_status === 'shifted' AND clarifying_question === null
        → reset missing_slots, set recommended_next_action: 'reroute'  // self-correct
      recalculate decision_readiness
      update current_intent, ambiguity_level, risk_level

workerAgent.run() → WorkerEvidence
  → decisionState.ingest(evidence):
      apply confidence_impact (clamped to [0, 1])
      recalculate decision_readiness
      set recommended_next_action: 'review'

reviewerAgent.run() → ReviewResult
  → decisionState.ingest(evidence):
      if pass === true → set recommended_next_action: 'approve'
      if intent_alignment === 'misaligned' → set recommended_next_action: 'reroute'
      if pass === false AND intent_alignment !== 'misaligned' → set recommended_next_action: 'reroute' (quality fix)
```

**Lifecycle:** Initialized at session start. Updated after each agent call. **Persisted before every return** (including early clarification returns) so no evidence is lost. One decision state per session.

---

## 4. Pipeline Runner

**File:** `src/agents/pipeline.ts`

Entry point called by `ChatThread` on each user message submission.

**Signature:**
```ts
type Session = {
  id: string;
  messages: ChatMessage[];
}

async function runPipeline(
  message: string,
  session: Session,
  apiKey: string,
): Promise<PipelineResult>

type PipelineResult =
  | { type: 'clarification'; message: string }
  | { type: 'result'; data: AICalorieResult }
  | { type: 'error'; message: string }
```

**Flow:**
```
1. Load or init decisionState for session

2. Intent Convergence Agent — mode: 'initial_discovery' (CP1)
   → evidence → decisionState.ingest()
   → if recommended_next_action === 'clarify' or 'stop':
        await persistDecisionState(session.id, decisionState)  // persist before return
        return { type: 'clarification', message: intentEvidence.clarifying_question }
   → set recommended_next_action: 'orchestrate'

3. Orchestrator Agent
   → receives { decisionState, allowedSkills, allowedTools, riskPolicy }
   → returns OrchestrationPlan

4. Workers (parallel)
   → let merged = mergeWorkerResults(await Promise.all(plan.agents.map(runWorker)))
   → decisionState.ingest(workerEvidence)  // sets recommended_next_action: 'review'

5. Intent Convergence Agent — mode: 'post_worker_checkpoint' (CP2)
   → evidence with workerOutput → decisionState.ingest()
   → two possible shifts:
      a. recommended_next_action === 'clarify' (shift needs user input):
           await persistDecisionState(session.id, decisionState)
           return { type: 'clarification', message: driftEvidence.clarifying_question }
      b. recommended_next_action === 'reroute' (self-correctable shift):
           plan = await orchestratorAgent.run({ decisionState, allowedSkills, allowedTools, riskPolicy })
           merged = mergeWorkerResults(await Promise.all(plan.agents.map(runWorker)))
           decisionState.ingest(workerEvidence)

6. Intent-Convergent RALPH loop (max 3 iterations)
   a. Reviewer Agent → reviewEvidence → decisionState.ingest(reviewEvidence)
   b. Intent Convergence Agent — mode: 'review_alignment_checkpoint' (CP3)
      → checkpointEvidence → decisionState.ingest(checkpointEvidence)
   c. recommended_next_action:
      'approve' → break (approved ✓)
      'reroute' + checkpointEvidence.intent_status === 'shifted':
         → plan = await orchestratorAgent.run({ decisionState, ... })
         → merged = mergeWorkerResults(await runAllWorkers(plan))
         → continue loop
      'reroute' + checkpointEvidence.intent_status !== 'shifted':
         → merged = await retryWorkers(plan, reviewEvidence.retry_hint, userProfile)
         → continue loop (quality fix only)
      'stop' → break (best effort after max retries)

7. await persistDecisionState(session.id, decisionState)
8. return { type: 'result', data: merged }
```

**Intent shift resolution rule:**

An intent shift resolves in one of two ways. The Intent Convergence Agent signals which:

| Scenario | `next_action` | `clarifying_question` | Resolution |
|----------|--------------|----------------------|------------|
| Shift detectable internally — wrong agents dispatched but intent is clear from history | `'reroute'` | `null` | Re-orchestrate silently |
| Shift requires user input — genuinely ambiguous, context missing | `'clarify'` | non-null string | Ask user, pause pipeline |

The pipeline never asks the user if the agent can self-correct. It only surfaces a clarification when the DSM cannot resolve intent from the existing conversation history.

---

## 5. Chat UI

### 5.1 Components

| File | Responsibility |
|------|---------------|
| `src/features/ai/AILogPage.tsx` | Refactored shell — renders ChatThread, manages session lifecycle |
| `src/features/ai/ChatThread.tsx` | Message thread — renders user and agent messages, calls `runPipeline()` on submit |
| `src/features/ai/ChatInput.tsx` | Input bar at bottom — handles text submit, send button |
| `src/features/ai/ResultCard.tsx` | Editable result card rendered as an agent message bubble — shows items, totals, edit + save actions |
| `src/features/ai/SessionList.tsx` | Previous session history — title (first message, truncated) + date |

### 5.2 Message types

```ts
type ChatMessage =
  | { role: 'user'; content: string; timestamp: number }
  | { role: 'agent'; content: TextContent | ResultCardContent; timestamp: number }

type TextContent = { type: 'text'; text: string }
type ResultCardContent = { type: 'result_card'; data: AICalorieResult }
```

### 5.3 Session lifecycle

- New session created automatically when user opens `/log`
- Session persists until user taps "New chat"
- Previous sessions accessible via `SessionList` (title = first message, truncated to 60 chars)
- User replies to clarification questions continue the same session — `runPipeline()` receives full `session.messages` history each call
- "Save to Log" on a ResultCard commits items to the existing `logs` IndexedDB table with `session_id` attached

---

## 6. IndexedDB Schema

Three new tables added to `src/lib/db.ts` (Dexie):

```ts
// New tables
sessions: '++id, created_at, updated_at'
messages: '++id, session_id, timestamp'
decision_states: '++id, session_id'

// Existing table — add column
logs: '++id, date, session_id'   // session_id is new, optional
```

**sessions:**
```ts
{ id: string; created_at: number; updated_at: number; title: string }
```

**messages:**
```ts
{ id: string; session_id: string; role: 'user' | 'agent'; content: TextContent | ResultCardContent; timestamp: number }
```

**decision_states:**
```ts
{ id: string; session_id: string; state: DecisionState; updated_at: number }
// 1:1 with sessions — one decision state snapshot per session, updated after each pipeline run
```

---

## 7. File Structure

```
src/
├── agents/
│   ├── types.ts              — all shared agent types (IntentDecision, OrchestrationPlan, ReviewResult, DecisionState, PipelineResult, etc.)
│   ├── decision-state.ts     — Decision State Layer: state store + rule-based ingest()
│   ├── pipeline.ts           — pipeline runner: full flow orchestration
│   ├── intent.ts             — Intent Convergence Agent
│   ├── orchestrator.ts       — Orchestrator Agent
│   ├── reviewer.ts           — Reviewer Agent (Pro)
│   └── workers/
│       ├── food.ts           — Food Worker Agent
│       └── exercise.ts       — Exercise Worker Agent
├── features/ai/
│   ├── AILogPage.tsx         — refactored shell
│   ├── ChatThread.tsx        — message thread
│   ├── ChatInput.tsx         — input bar
│   ├── ResultCard.tsx        — editable result card as agent message
│   └── SessionList.tsx       — session history
└── lib/
    └── db.ts                 — extended with sessions, messages, decision_states tables
```

**`src/lib/gemini.ts` is unchanged.** The eval harness continues to call `estimateCalories()` directly. Workers in `src/agents/workers/` replace it as the call site from `AILogPage`.

---

## 8. What Is Not In Scope

- Photo-based input (existing skip in eval harness applies here too)
- Additional worker agents beyond food and exercise (architecture supports them; implementation deferred)
- Session search or filtering in SessionList
- Streaming responses (single-turn calls per agent)
