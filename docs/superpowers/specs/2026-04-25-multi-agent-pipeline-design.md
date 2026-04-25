# Multi-Agent Pipeline Design

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the single `estimateCalories()` call with a multi-agent pipeline that continuously reduces ambiguity, routes to the right worker agents, reviews output quality, and surfaces results inside a persistent chat thread.

**Architecture:** Intent Convergence Agent → Decision State Manager → Orchestrator → Worker Agents (parallel) → Reviewer → Intent Checkpoint → DSM → Continue / Clarify / Reroute / Stop. The DSM is the single source of truth — all agents produce evidence that feeds into it; rule-based logic applies updates. No agent has a private local understanding of intent.

**Tech Stack:** Gemini 2.5 Flash (Intent, Orchestrator, Workers), Gemini 2.5 Pro (Reviewer), Google Generative AI SDK, Dexie (IndexedDB), React, TypeScript.

---

## 1. Design Principles

- **Agents produce evidence, not decisions.** Each agent returns a structured JSON object. The Decision State Manager applies rule-based logic to update shared state.
- **LLM proposes → rules validate → state updates.** No LLM freely rewrites state.
- **One shared truth.** Every agent reads from the DSM. Drift is prevented because no agent can act on a stale or local version of intent.
- **Intent is tracked continuously.** The Intent Convergence Agent runs at three checkpoints — before orchestration, after workers, and inside the RALPH loop — not just once at the start.
- **RALPH loop = quality + intent.** Each retry iteration checks both output quality (Reviewer) and intent alignment (Intent Checkpoint). A technically correct answer to the wrong question is still a failure.

---

## 2. Agent Contracts

### 2.1 Intent Convergence Agent
**File:** `src/agents/intent.ts`
**Model:** Gemini 2.5 Flash

**Input:**
```ts
{
  message: string;
  history: ChatMessage[];
  userProfile: UserProfile;
  dsm: DecisionState;
  workerOutput?: AICalorieResult;   // provided at CP2 and CP3
  reviewEvidence?: ReviewResult;    // provided at CP3
  attempt?: number;                  // provided at CP3
}
```

**Output — IntentDecision:**
```ts
{
  intent_status: 'confirmed' | 'uncertain' | 'shifted' | 'invalid';
  current_intent: string;
  confidence: number;          // 0–1
  completeness: number;        // 0–1
  ambiguity_penalty: number;   // 0–1
  missing_slots: string[];
  next_action: 'continue' | 'clarify' | 'reroute' | 'stop';
  clarifying_question: string | null;
}
```

**Called at three checkpoints:**
- **CP1** (before orchestration): assesses initial readiness from user message
- **CP2** (after workers): detects intent drift against worker output
- **CP3** (inside RALPH loop): evaluates whether reviewer evidence warrants retry, reroute, or approval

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
  dsm: DecisionState;
  history: ChatMessage[];
}
```

**Output — OrchestrationPlan:**
```ts
{
  agents: AgentType[];                      // e.g. ['food', 'exercise']
  tasks: Record<AgentType, string>;         // per-agent task description
}

type AgentType = 'food' | 'exercise';       // extensible
```

Reads from DSM to determine which worker(s) the current intent requires. Workers are run in parallel via `Promise.all` when multiple are selected.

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
- `confidence_impact` feeds into DSM to adjust `decision_readiness`

---

### 2.4 Reviewer Agent
**File:** `src/agents/reviewer.ts`
**Model:** Gemini 2.5 Pro (LLM-as-judge)

**Input:**
```ts
{
  result: AICalorieResult;
  dsm: DecisionState;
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

Checks: profile data usage, invariants (positive calories, correct entryType), value ranges, intent alignment against DSM's `current_intent`.

---

## 3. Decision State Manager

**File:** `src/agents/decision-state.ts`

The DSM is a deterministic state store. It is not an LLM. It holds the single shared truth about the current pipeline run and is passed into every agent call.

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
  recommended_next_action: 'continue' | 'clarify' | 'reroute' | 'stop';
}
```

**Update pattern — LLM proposes → rules validate → state updates:**

```
intentAgent.run() → IntentDecision evidence
  → dsm.ingest(evidence):
      bounds-check confidence to [0, 1]
      if intent_status === 'shifted' AND clarifying_question !== null
        → reset missing_slots, set recommended_next_action: 'clarify'
      if intent_status === 'shifted' AND clarifying_question === null
        → reset missing_slots, set recommended_next_action: 'reroute'  // self-correct
      recalculate decision_readiness
      update current_intent, ambiguity_level, risk_level

workerAgent.run() → WorkerEvidence
  → dsm.ingest(evidence):
      apply confidence_impact (clamped to [0, 1])
      recalculate decision_readiness

reviewerAgent.run() → ReviewResult
  → dsm.ingest(evidence):
      if pass === true → set recommended_next_action: 'continue'
      if intent_alignment === 'misaligned' → set recommended_next_action: 'reroute'
      if pass === false AND intent_alignment !== 'misaligned' → set recommended_next_action: 'reroute' (quality fix)
```

**Lifecycle:** Initialized at session start. Updated after each agent call. Persisted to IndexedDB (`decision_states` table) at pipeline end. One DSM per session.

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
1. Load or init DSM for session

2. Intent Convergence Agent (CP1)
   → evidence → dsm.ingest()
   → if recommended_next_action !== 'continue' → return clarification

3. Orchestrator Agent
   → reads DSM → returns OrchestrationPlan

4. Workers (parallel)
   → Promise.all(plan.agents.map(runWorker))
   → merge results
   → dsm.ingest(workerEvidence)

5. Intent Convergence Agent (CP2 — drift detection)
   → evidence with workerOutput → dsm.ingest()
   → two possible shifts:
      a. Shift requires user input (missing context, ambiguous):
         → return { type: 'clarification', message: driftEvidence.clarifying_question }
      b. Shift is internally correctable (wrong agents dispatched, intent clear):
         → re-run Orchestrator with updated DSM → new plan → re-run workers
         → continue to RALPH loop with new merged result

6. RALPH loop (max 3 iterations)
   a. Reviewer Agent → reviewEvidence → dsm.ingest(reviewEvidence)
   b. Intent Convergence Agent (CP3) → checkpointEvidence → dsm.ingest(checkpointEvidence)
   c. recommended_next_action:
      'continue' → break (approved ✓)
      'reroute' + intent_status === 'shifted':
         → re-run Orchestrator with updated DSM → new plan → re-run all workers
         → continue loop with new merged result
      'reroute' + intent_status !== 'shifted':
         → retryWorkers(same plan, reviewEvidence.retry_hint)
         → continue loop (quality fix only)
      'stop' → break (best effort)

7. Persist DSM to IndexedDB
8. Return { type: 'result', data: merged }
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
// 1:1 with sessions — one DSM snapshot per session, updated after each pipeline run
```

---

## 7. File Structure

```
src/
├── agents/
│   ├── types.ts              — all shared agent types (IntentDecision, OrchestrationPlan, ReviewResult, DecisionState, PipelineResult, etc.)
│   ├── decision-state.ts     — DSM: state store + rule-based ingest()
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
