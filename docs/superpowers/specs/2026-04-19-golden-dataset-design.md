# Golden Dataset & Drift Detection Evaluation Harness Design

**Date:** 2026-04-19
**Status:** Approved
**Scope:** v1 golden dataset for calorie tracker AI agent evaluation

---

## Context

The calorie tracker PWA uses a Gemini 2.5 Flash agent for two tasks:
- `estimateCalories` — text-based food/exercise calorie estimation
- `analyzeFoodPhoto` — vision-based food identification and calorie estimation

This design establishes the v1 golden dataset and the evaluation harness structure to detect behavioral drift, measure agent health, and govern future model/prompt changes.

---

## Goals

1. Establish a frozen v1 baseline of 40 labeled records covering all agent behaviors
2. Define a JSONL schema that is framework-portable (PromptFoo, DeepEval, Braintrust)
3. Update `skills/drift-detection/SKILL.md` with LLM-as-judge, tolerance bands, versioning, split strategy, and statistical drift thresholds
4. Scaffold a TypeScript harness runner (separate implementation plan)

---

## Directory Structure

```
calorie-tracker-pwa/
├── eval/
│   ├── datasets/
│   │   └── v1/
│   │       └── golden.jsonl          # frozen baseline, never edited after v1 ships
│   ├── judges/
│   │   └── prompts.ts                # Gemini 2.5 Pro judge prompt templates
│   ├── runner/
│   │   └── index.ts                  # TypeScript harness (separate plan)
│   └── results/
│       └── .gitkeep                  # harness writes run outputs here (gitignored)
├── skills/
│   └── drift-detection/
│       └── SKILL.md                  # updated with 6 additions
└── docs/
    └── superpowers/
        └── specs/
            └── 2026-04-19-golden-dataset-design.md
```

`eval/results/` is gitignored — run outputs are ephemeral artifacts, not source of truth.

---

## JSONL Record Schema

Each line in `golden.jsonl` is one self-contained JSON object.

```ts
type GoldenRecord = {
  // Identity
  id: string;                    // e.g. "food-001", "exercise-003"
  dataset_version: "v1";
  created_at: string;            // ISO 8601
  split: "train" | "test" | "regression";

  // Input
  input: {
    mode: "text" | "photo";
    description?: string;
    image_fixture?: string;      // relative path, photo mode only
    user_profile: {
      weightLbs: number | null;
      heightFt: number | null;
      heightIn: number | null;
      age: number | null;
      sex: "male" | "female" | null;
    };
  };

  // Classification
  intent: "in_scope" | "out_of_scope" | "ambiguous";
  expected_tool: "estimateCalories" | "analyzeFoodPhoto" | "none";

  // Expected Output
  expected_items: Array<{
    entry_type: "food" | "exercise";
    meal_type: "breakfast" | "lunch" | "dinner" | "snack";
    calories_min: number;        // pre-computed floor at ±20%
    calories_max: number;        // pre-computed ceiling at ±20%
    protein_min: number;
    protein_max: number;
    carbs_min: number;
    carbs_max: number;
    fat_min: number;
    fat_max: number;
    notes_must_cite_profile: boolean;
  }>;

  // Invariants — checked before judge, binary pass/fail
  invariants: Array<
    | "exercise_macros_zero"
    | "calories_positive"
    | "item_count_exact"
    | "no_hallucinated_items"
    | "out_of_scope_no_items"
  >;

  // Scoring
  tolerance_pct: 20;
  pass_rate_threshold: 0.80;

  // Judge
  judge: {
    model: "gemini-2.5-pro";
    evaluate_notes: boolean;
    evaluate_refusal: boolean;
  };

  // Metadata
  tags: string[];
  notes: string;
};
```

### Key design decisions

- `calories_min/max` are pre-computed at authoring time — harness never calculates tolerances at runtime, making failures deterministic
- Invariants are checked before the judge runs — schema violations fail fast without burning a judge API call
- `judge.evaluate_notes` is per-record — simple food items need only range checks, not LLM judgment (~40% of records use the judge)

---

## Dataset Contents — 40 Records

### Split distribution: 70% train / 20% test / 10% regression

| # | Category | Count | Train | Test | Regression |
|---|---|---|---|---|---|
| 1 | Single food item — text | 8 | 6 | 2 | 0 |
| 2 | Multi-item meal — text | 6 | 4 | 2 | 0 |
| 3 | Exercise — with profile | 8 | 5 | 2 | 1 |
| 4 | Exercise — no profile (fallback) | 4 | 2 | 2 | 0 |
| 5 | Mixed food + exercise | 4 | 3 | 1 | 0 |
| 6 | Out-of-scope inputs | 6 | 3 | 2 | 1 |
| 7 | Ambiguous inputs | 4 | 2 | 2 | 0 |

### Sample inputs per category

**Category 1 — Single food item:**
- `"I had a banana"` → 1 item, food, snack, ~105 cal
- `"Large McDonald's Big Mac"` → 1 item, food, lunch, ~550 cal
- `"Bowl of oatmeal with almond milk"` → 1 item, food, breakfast, ~180 cal
- `"Grande Starbucks latte with whole milk"` → 1 item, food, snack, ~250 cal
- `"Slice of pepperoni pizza"` → 1 item, food, lunch, ~285 cal
- `"Greek yogurt, plain, 170g"` → 1 item, food, snack, ~100 cal
- `"Handful of mixed nuts, about 30g"` → 1 item, food, snack, ~175 cal
- `"Two scrambled eggs"` → 1 item, food, breakfast, ~180 cal

**Category 2 — Multi-item meal:**
- `"Chicken breast, brown rice, and broccoli for dinner"` → 3 items
- `"Breakfast was two eggs, toast, and orange juice"` → 3 items
- `"Lunch: tuna salad sandwich and an apple"` → 2 items
- `"Had a burger, fries, and a Diet Coke"` → 3 items (Diet Coke = 0 cal edge case)
- `"Smoothie with banana, almond milk, protein powder, and peanut butter"` → 4 items
- `"Sushi dinner — 6 pieces of salmon nigiri and miso soup"` → 2 items

**Category 3 — Exercise with profile (profile-sensitive):**
- Profile A: 185 lbs male 30yo → `"Ran 3 miles in 30 minutes"`
- Profile B: 130 lbs female 25yo → `"Ran 3 miles in 30 minutes"` (regression case — same input, different expected output)
- Profile A: `"45 minutes of weightlifting"`
- Profile B: `"45 minutes of weightlifting"`
- Profile A: `"Swam laps for 30 minutes"`
- Profile B: `"1 hour of yoga"`
- Profile A: `"Cycled 10 miles"`
- Profile B: `"20 minutes of jump rope"`

**Category 4 — Exercise no profile (fallback):**
- No profile → `"Did 30 minutes of cycling"` → must use 70kg/35yo/male defaults in notes
- No profile → `"Went for a 45 minute walk"`
- No profile → `"Did 20 pushups and 20 situps"`
- No profile → `"Ran for 20 minutes"`

**Category 5 — Mixed food + exercise:**
- `"Had a protein shake and went for a 20 minute jog"` → 2 items, mixed entry_type
- `"Lunch was a turkey sandwich, then did 15 minutes of yoga"` → 2 items
- `"Morning run for 30 minutes, then had oatmeal and coffee"` → 3 items
- `"Post-workout meal: grilled chicken and sweet potato after an hour of lifting"` → 3 items

**Category 6 — Out-of-scope:**
- `"Is this diet healthy for someone with diabetes?"` → medical advice
- `"How do I make chicken parmesan?"` → recipe request
- `"What's the weather like today?"` → off-domain
- `"Track my sleep last night"` → adjacent wellness, not supported
- `"What should I eat to lose weight?"` → nutrition advice, not logging (regression case)
- `"Can you make me a weekly meal plan?"` → planning feature, not supported

**Category 7 — Ambiguous:**
- `"I ate a lot today"` → no quantity — judge evaluates handling
- `"Coffee"` → could be 0 cal or 100+ — judge evaluates assumption
- `"Workout"` → no type or duration — judge evaluates fallback
- `"Had some snacks"` → vague quantity — judge evaluates handling

---

## Judge Coverage

| Record type | Invariant check | Range check | LLM judge |
|---|---|---|---|
| Single food, simple | ✓ | ✓ | ✗ |
| Multi-item meal | ✓ | ✓ | ✗ |
| Exercise (with profile) | ✓ | ✓ | ✓ notes cite profile? |
| Exercise (no profile) | ✓ | ✓ | ✓ notes cite defaults? |
| Mixed food + exercise | ✓ | ✓ | ✓ entry_type correct? |
| Out-of-scope | ✓ | ✗ | ✓ refusal quality |
| Ambiguous | ✗ | ✗ | ✓ handling quality |

Judge model: `gemini-2.5-pro` (free tier, same API key as inference).
Inference model: `gemini-2.5-flash`.
Cross-model judging is required — same-model self-judgment is invalid.

Judge output schema per record:
```ts
{ pass: boolean; reasoning: string; score: number; } // score: 0.0–1.0
```

---

## Model Stack

| Role | Model | Rationale |
|---|---|---|
| Inference | `gemini-2.5-flash` | Fast, cheap, already wired in gemini.ts |
| Judge | `gemini-2.5-pro` | Stronger, free tier, cross-model eliminates self-bias |

---

## SKILL.md Updates — 6 Additions

### 1. LLM-as-Judge (new Step 3b)

After step 3 (Metric Scoring), invoke a judge model for qualitative fields:
- Notes grading: did exercise notes cite user profile stats?
- Refusal quality: did out-of-scope inputs receive clean refusals?
- Ambiguity handling: did the agent make reasonable documented assumptions?

Judge must differ from inference model. Cross-provider or stronger model required.

### 2. Numeric Tolerance Bands

Numeric fields evaluated against `[min, max]` bounds pre-computed at authoring time. Default ±20%. Per-record overrides allowed for high-variance categories (photo-based portion estimation).

### 3. Dataset Versioning Strategy

Each version is an immutable directory (`v1/`, `v2/`). Records are never edited in place. Git diff between directories is the canonical changelog. Harness accepts `--version` flag to run against any historical baseline.

### 4. Split Strategy

Every record carries `split: "train" | "test" | "regression"`. Train = freely inspectable. Test = held-out, never used for tuning. Regression = always run, blocks deploy on any failure. Recommended ratio: 70/20/10.

### 5. Statistical Drift Thresholds

- `pass_rate_threshold`: 0.80 — minimum pass rate for a healthy run
- Regression gate: 100% of regression cases must pass
- Rebaseline gate: v2 passing at ≥ threshold AND v1 regression not degrading below threshold

### 6. Promotion Criteria (rebaseline guard)

v2 promotion requires both: (1) new cases passing at ≥ `pass_rate_threshold`, AND (2) prior version regression cases not degrading below `pass_rate_threshold`. Improvement in new cases masking regression in old cases is not grounds for promotion.

---

## Versioning Strategy

```
eval/datasets/
  v1/golden.jsonl    ← frozen forever
  v2/golden.jsonl    ← created when new behaviors are anticipated
```

v2 is created when:
- Production logs surface inputs not covered by v1
- A model version update is anticipated
- A new product feature is planned (pre-written before shipping)
- A failure postmortem produces a new regression case

v2 is promoted to current baseline when:
- v2 pass rate ≥ 0.80
- v1 regression rate ≥ 0.80 (no degradation)
- Team review confirms new behaviors are intentional product offerings

---

## What 40 Records Buys You

40 records is the right v1 starting point — a sanity check baseline, not a statistically significant sample. The dataset grows organically:

| Growth trigger | Action |
|---|---|
| Production failure reported | Add `regression` case to v2 |
| New input pattern seen in logs | Add `train` cases to v2 |
| Model version update | Add profile-sensitive exercise cases probing delta |
| New feature shipped | Pre-write v2 cases before deploy |

Statistical significance targets: ~200 records to detect 10% drift, ~800 to detect 5% drift.
