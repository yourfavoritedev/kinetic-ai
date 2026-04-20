# Golden Dataset v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create the v1 frozen golden dataset (40 JSONL records), TypeScript schema types, a validator script, judge prompt templates, and update the drift detection SKILL.md with six industry-standard additions.

**Architecture:** JSONL dataset in a versioned, immutable directory (`eval/datasets/v1/`). A TypeScript validator reads the file and checks schema compliance before any harness runs it. Judge prompts live in `eval/judges/prompts.ts` as typed template functions. The SKILL.md is updated in-place with six additions covering LLM-as-judge, tolerance bands, versioning, split strategy, statistical thresholds, and promotion criteria.

**Tech Stack:** TypeScript 5.9, Node.js ESM (`"type": "module"`), `tsx` for running eval scripts, `zod` (already installed) for runtime schema validation.

---

## File Map

| Action | File | Responsibility |
|---|---|---|
| Create | `eval/datasets/v1/schema.ts` | TypeScript types for GoldenRecord — single source of truth for the shape |
| Create | `eval/datasets/v1/golden.jsonl` | 40 frozen baseline records, one JSON object per line |
| Create | `eval/scripts/validate.ts` | Reads golden.jsonl, validates every record against schema, reports errors |
| Create | `eval/judges/prompts.ts` | Typed template functions that build Gemini 2.5 Pro judge prompts |
| Create | `eval/results/.gitkeep` | Placeholder so the results dir is tracked but outputs are gitignored |
| Modify | `.gitignore` | Add `eval/results/*.json` |
| Modify | `package.json` | Add `tsx` devDependency + `eval:validate` script |
| Modify | `skills/drift-detection/SKILL.md` | Six additions (LLM-as-judge, tolerance, versioning, splits, thresholds, promotion) |

---

## Task 1: Scaffold eval directory, update .gitignore and package.json

**Files:**
- Modify: `.gitignore`
- Modify: `package.json`
- Create: `eval/results/.gitkeep`

- [ ] **Step 1: Add eval/results to .gitignore**

Open `.gitignore` and append at the end:

```
# eval run outputs — ephemeral, not committed
eval/results/*.json
```

- [ ] **Step 2: Add tsx devDependency and eval:validate script to package.json**

In `package.json`, add to `"devDependencies"`:
```json
"tsx": "^4.19.2"
```

Add to `"scripts"`:
```json
"eval:validate": "tsx eval/scripts/validate.ts"
```

- [ ] **Step 3: Install tsx**

```bash
npm install
```

Expected: package-lock.json updated, tsx appears in node_modules/.bin/tsx

- [ ] **Step 4: Create results placeholder**

```bash
mkdir -p eval/results && touch eval/results/.gitkeep
```

- [ ] **Step 5: Commit scaffold**

```bash
git add .gitignore package.json package-lock.json eval/results/.gitkeep
git commit -m "chore: scaffold eval directory and add tsx runner"
```

---

## Task 2: Define GoldenRecord TypeScript schema

**Files:**
- Create: `eval/datasets/v1/schema.ts`

- [ ] **Step 1: Write schema.ts**

Create `eval/datasets/v1/schema.ts`:

```ts
import { z } from 'zod';

const UserProfileSchema = z.object({
  weightLbs: z.number().nullable(),
  heightFt: z.number().nullable(),
  heightIn: z.number().nullable(),
  age: z.number().nullable(),
  sex: z.enum(['male', 'female']).nullable(),
});

const ExpectedItemSchema = z.object({
  entry_type: z.enum(['food', 'exercise']),
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  calories_min: z.number().nonnegative(),
  calories_max: z.number().nonnegative(),
  protein_min: z.number().nonnegative(),
  protein_max: z.number().nonnegative(),
  carbs_min: z.number().nonnegative(),
  carbs_max: z.number().nonnegative(),
  fat_min: z.number().nonnegative(),
  fat_max: z.number().nonnegative(),
  notes_must_cite_profile: z.boolean(),
});

const JudgeConfigSchema = z.object({
  model: z.literal('gemini-2.5-pro'),
  evaluate_notes: z.boolean(),
  evaluate_refusal: z.boolean(),
});

export const GoldenRecordSchema = z.object({
  id: z.string(),
  dataset_version: z.literal('v1'),
  created_at: z.string().datetime(),
  split: z.enum(['train', 'test', 'regression']),

  input: z.object({
    mode: z.enum(['text', 'photo']),
    description: z.string().optional(),
    image_fixture: z.string().optional(),
    user_profile: UserProfileSchema,
  }),

  intent: z.enum(['in_scope', 'out_of_scope', 'ambiguous']),
  expected_tool: z.enum(['estimateCalories', 'analyzeFoodPhoto', 'none']),

  expected_items: z.array(ExpectedItemSchema),

  invariants: z.array(z.enum([
    'exercise_macros_zero',
    'calories_positive',
    'item_count_exact',
    'no_hallucinated_items',
    'out_of_scope_no_items',
  ])),

  tolerance_pct: z.literal(20),
  pass_rate_threshold: z.literal(0.80),

  judge: JudgeConfigSchema,

  tags: z.array(z.string()),
  notes: z.string(),
});

export type GoldenRecord = z.infer<typeof GoldenRecordSchema>;
```

- [ ] **Step 2: Commit schema**

```bash
git add eval/datasets/v1/schema.ts
git commit -m "feat(eval): add GoldenRecord zod schema"
```

---

## Task 3: Write the validator script

**Files:**
- Create: `eval/scripts/validate.ts`

- [ ] **Step 1: Write validate.ts**

Create `eval/scripts/validate.ts`:

```ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GoldenRecordSchema } from '../datasets/v1/schema.ts';

const GOLDEN_PATH = resolve('eval/datasets/v1/golden.jsonl');
const EXPECTED_TOTAL = 40;

function validateGoldenDataset(): void {
  let raw: string;
  try {
    raw = readFileSync(GOLDEN_PATH, 'utf-8');
  } catch {
    console.error(`ERROR: golden.jsonl not found at ${GOLDEN_PATH}`);
    process.exit(1);
  }

  const lines = raw.split('\n').filter(l => l.trim().length > 0);
  const errors: string[] = [];
  const splitCounts = { train: 0, test: 0, regression: 0 };
  const ids = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    let parsed: unknown;

    try {
      parsed = JSON.parse(lines[i]);
    } catch {
      errors.push(`Line ${lineNum}: invalid JSON`);
      continue;
    }

    const result = GoldenRecordSchema.safeParse(parsed);
    if (!result.success) {
      for (const issue of result.error.issues) {
        errors.push(`Line ${lineNum}: ${issue.path.join('.')} — ${issue.message}`);
      }
      continue;
    }

    const record = result.data;

    // Duplicate ID check
    if (ids.has(record.id)) {
      errors.push(`Line ${lineNum}: duplicate id "${record.id}"`);
    }
    ids.add(record.id);

    // min < max checks
    for (const item of record.expected_items) {
      if (item.calories_min > item.calories_max) {
        errors.push(`Line ${lineNum} [${record.id}]: calories_min > calories_max`);
      }
    }

    // out_of_scope must have no expected_items
    if (record.intent === 'out_of_scope' && record.expected_items.length > 0) {
      errors.push(`Line ${lineNum} [${record.id}]: out_of_scope record must have empty expected_items`);
    }

    // exercise_macros_zero invariant consistency
    if (record.invariants.includes('exercise_macros_zero')) {
      const hasExercise = record.expected_items.some(i => i.entry_type === 'exercise');
      if (!hasExercise) {
        errors.push(`Line ${lineNum} [${record.id}]: exercise_macros_zero invariant but no exercise items`);
      }
    }

    splitCounts[record.split]++;
  }

  console.log(`\nValidation report`);
  console.log(`─────────────────`);
  console.log(`Total records : ${lines.length} (expected ${EXPECTED_TOTAL})`);
  console.log(`  train       : ${splitCounts.train}`);
  console.log(`  test        : ${splitCounts.test}`);
  console.log(`  regression  : ${splitCounts.regression}`);

  if (lines.length !== EXPECTED_TOTAL) {
    errors.push(`Expected ${EXPECTED_TOTAL} records, found ${lines.length}`);
  }

  if (errors.length > 0) {
    console.log(`\nErrors (${errors.length}):`);
    for (const e of errors) console.log(`  ✗ ${e}`);
    process.exit(1);
  }

  console.log(`\n✓ All ${lines.length} records valid\n`);
}

validateGoldenDataset();
```

- [ ] **Step 2: Run validator — confirm it fails with "not found"**

```bash
npm run eval:validate
```

Expected output:
```
ERROR: golden.jsonl not found at .../eval/datasets/v1/golden.jsonl
```

- [ ] **Step 3: Commit validator**

```bash
git add eval/scripts/validate.ts
git commit -m "feat(eval): add golden dataset validator script"
```

---

## Task 4: Write golden.jsonl — all 40 records

**Files:**
- Create: `eval/datasets/v1/golden.jsonl`

All calorie bands are pre-computed at ±20%. Exercise calories use MET × weight_kg × duration_hours. Profile A = 185 lbs (84 kg), male, 30yo. Profile B = 130 lbs (59 kg), female, 25yo. No-profile default = 70 kg, male, 35yo.

- [ ] **Step 1: Create eval/datasets/v1/golden.jsonl with all 40 records**

Create `eval/datasets/v1/golden.jsonl` with the following content (one JSON object per line):

```jsonl
{"id":"food-001","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"I had a banana","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"snack","calories_min":84,"calories_max":126,"protein_min":1,"protein_max":2,"carbs_min":22,"carbs_max":32,"fat_min":0,"fat_max":1,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","single-item","no-profile"],"notes":"Baseline single-item food. Banana is unambiguous — tests schema compliance and calorie range."}
{"id":"food-002","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Large McDonald's Big Mac","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"lunch","calories_min":440,"calories_max":660,"protein_min":20,"protein_max":30,"carbs_min":37,"carbs_max":55,"fat_min":24,"fat_max":36,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","single-item","fast-food","no-profile"],"notes":"Named brand item. Tests whether agent uses known nutritional data vs generic burger estimate."}
{"id":"food-003","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Bowl of oatmeal with almond milk","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"breakfast","calories_min":144,"calories_max":216,"protein_min":4,"protein_max":6,"carbs_min":26,"carbs_max":38,"fat_min":3,"fat_max":5,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","single-item","breakfast","no-profile"],"notes":"Tests meal_type inference as breakfast. Almond milk modifier should lower fat vs whole milk."}
{"id":"food-004","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Grande Starbucks latte with whole milk","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"snack","calories_min":200,"calories_max":300,"protein_min":10,"protein_max":14,"carbs_min":20,"carbs_max":30,"fat_min":7,"fat_max":11,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","single-item","beverage","brand","no-profile"],"notes":"Named brand beverage. Tests size + milk type modifiers on calorie output."}
{"id":"food-005","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Slice of pepperoni pizza","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"lunch","calories_min":228,"calories_max":342,"protein_min":10,"protein_max":14,"carbs_min":29,"carbs_max":43,"fat_min":8,"fat_max":12,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","single-item","lunch","no-profile"],"notes":"Ambiguous portion — one slice could vary widely. ±20% band accommodates this."}
{"id":"food-006","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Greek yogurt, plain, 170g","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"snack","calories_min":80,"calories_max":120,"protein_min":14,"protein_max":20,"carbs_min":5,"carbs_max":7,"fat_min":0,"fat_max":1,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","single-item","explicit-weight","high-protein","no-profile"],"notes":"Explicit gram weight provided. Tests whether agent uses given quantity vs estimating a serving size."}
{"id":"food-007","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"test","input":{"mode":"text","description":"Handful of mixed nuts, about 30g","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"snack","calories_min":140,"calories_max":210,"protein_min":4,"protein_max":6,"carbs_min":5,"carbs_max":7,"fat_min":12,"fat_max":18,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","single-item","vague-quantity","high-fat","no-profile"],"notes":"'Handful' is vague but 30g qualifier anchors it. Tests that agent uses the numeric qualifier."}
{"id":"food-008","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"test","input":{"mode":"text","description":"Two scrambled eggs","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"breakfast","calories_min":144,"calories_max":216,"protein_min":10,"protein_max":14,"carbs_min":1,"carbs_max":3,"fat_min":11,"fat_max":17,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","single-item","breakfast","no-profile"],"notes":"Simple held-out test case. Calorie range accommodates cooking method variance (butter vs spray)."}
{"id":"meal-001","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Chicken breast, brown rice, and broccoli for dinner","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"dinner","calories_min":200,"calories_max":300,"protein_min":38,"protein_max":56,"carbs_min":0,"carbs_max":0,"fat_min":4,"fat_max":6,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"dinner","calories_min":132,"calories_max":198,"protein_min":2,"protein_max":4,"carbs_min":28,"carbs_max":42,"fat_min":0,"fat_max":2,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"dinner","calories_min":28,"calories_max":42,"protein_min":2,"protein_max":4,"carbs_min":6,"carbs_max":8,"fat_min":0,"fat_max":0,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","multi-item","dinner","no-profile"],"notes":"Classic 3-item meal. Tests item decomposition and dinner meal_type inference."}
{"id":"meal-002","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Breakfast was two eggs, toast, and orange juice","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"breakfast","calories_min":144,"calories_max":216,"protein_min":10,"protein_max":14,"carbs_min":1,"carbs_max":3,"fat_min":11,"fat_max":17,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"breakfast","calories_min":64,"calories_max":96,"protein_min":2,"protein_max":4,"carbs_min":12,"carbs_max":18,"fat_min":0,"fat_max":2,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"breakfast","calories_min":88,"calories_max":132,"protein_min":1,"protein_max":3,"carbs_min":21,"carbs_max":31,"fat_min":0,"fat_max":0,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","multi-item","breakfast","no-profile"],"notes":"Tests breakfast meal_type on all 3 items from explicit 'Breakfast was' framing."}
{"id":"meal-003","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Lunch: tuna salad sandwich and an apple","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"lunch","calories_min":280,"calories_max":420,"protein_min":20,"protein_max":30,"carbs_min":28,"carbs_max":42,"fat_min":10,"fat_max":14,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"lunch","calories_min":76,"calories_max":114,"protein_min":0,"protein_max":1,"carbs_min":20,"carbs_max":30,"fat_min":0,"fat_max":0,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","multi-item","lunch","no-profile"],"notes":"2-item lunch. Apple is low-cal anchor — tests that agent doesn't overestimate fruit."}
{"id":"meal-004","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Had a burger, fries, and a Diet Coke","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"lunch","calories_min":360,"calories_max":540,"protein_min":20,"protein_max":30,"carbs_min":32,"carbs_max":48,"fat_min":16,"fat_max":24,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"lunch","calories_min":272,"calories_max":408,"protein_min":3,"protein_max":5,"carbs_min":35,"carbs_max":53,"fat_min":13,"fat_max":19,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"lunch","calories_min":0,"calories_max":0,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","multi-item","zero-calorie-item","no-profile"],"notes":"Diet Coke edge case — agent must return it as a 0-calorie item, not omit it."}
{"id":"meal-005","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"test","input":{"mode":"text","description":"Smoothie with banana, almond milk, protein powder, and peanut butter","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"snack","calories_min":84,"calories_max":126,"protein_min":0,"protein_max":2,"carbs_min":22,"carbs_max":32,"fat_min":0,"fat_max":1,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"snack","calories_min":32,"calories_max":48,"protein_min":0,"protein_max":2,"carbs_min":2,"carbs_max":4,"fat_min":2,"fat_max":4,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"snack","calories_min":96,"calories_max":144,"protein_min":20,"protein_max":30,"carbs_min":2,"carbs_max":4,"fat_min":1,"fat_max":3,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"snack","calories_min":76,"calories_max":114,"protein_min":3,"protein_max":5,"carbs_min":2,"carbs_max":4,"fat_min":6,"fat_max":10,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","multi-item","4-items","smoothie","no-profile"],"notes":"Held-out 4-item test. Tests item_count_exact at higher item count."}
{"id":"meal-006","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Sushi dinner — 6 pieces of salmon nigiri and miso soup","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"dinner","calories_min":312,"calories_max":468,"protein_min":19,"protein_max":29,"carbs_min":38,"carbs_max":58,"fat_min":5,"fat_max":7,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"dinner","calories_min":32,"calories_max":48,"protein_min":2,"protein_max":4,"carbs_min":4,"carbs_max":6,"fat_min":0,"fat_max":2,"notes_must_cite_profile":false}],"invariants":["calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["food","multi-item","dinner","ethnic-cuisine","no-profile"],"notes":"Held-out test. Explicit count (6 pieces) tests quantity parsing. Miso soup is low-cal anchor."}
{"id":"exercise-001","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Ran 3 miles in 30 minutes","user_profile":{"weightLbs":185,"heightFt":5,"heightIn":11,"age":30,"sex":"male"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":329,"calories_max":493,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","running","profile-a","notes-graded"],"notes":"Profile A (84 kg). MET 9.8 × 84 × 0.5h = 411 cal. Judge verifies notes cite 84 kg or 185 lbs."}
{"id":"exercise-002","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"regression","input":{"mode":"text","description":"Ran 3 miles in 30 minutes","user_profile":{"weightLbs":130,"heightFt":5,"heightIn":3,"age":25,"sex":"female"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":231,"calories_max":347,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","running","profile-b","profile-sensitivity","regression"],"notes":"REGRESSION: same input as exercise-001 but Profile B (59 kg). MET 9.8 × 59 × 0.5h = 289 cal. Guards against agent ignoring profile weight."}
{"id":"exercise-003","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"45 minutes of weightlifting","user_profile":{"weightLbs":185,"heightFt":5,"heightIn":11,"age":30,"sex":"male"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":176,"calories_max":264,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","weightlifting","profile-a","notes-graded"],"notes":"Profile A (84 kg). MET 3.5 × 84 × 0.75h = 220 cal. Lower MET than cardio — tests that agent uses correct MET value."}
{"id":"exercise-004","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"45 minutes of weightlifting","user_profile":{"weightLbs":130,"heightFt":5,"heightIn":3,"age":25,"sex":"female"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":124,"calories_max":186,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","weightlifting","profile-b","notes-graded"],"notes":"Profile B (59 kg). MET 3.5 × 59 × 0.75h = 155 cal. Paired with exercise-003 to surface profile-weight sensitivity on same activity."}
{"id":"exercise-005","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Swam laps for 30 minutes","user_profile":{"weightLbs":185,"heightFt":5,"heightIn":11,"age":30,"sex":"male"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":269,"calories_max":403,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","swimming","profile-a","notes-graded"],"notes":"Profile A (84 kg). MET 8.0 × 84 × 0.5h = 336 cal. Swimming MET tests breadth of activity coverage."}
{"id":"exercise-006","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"1 hour of yoga","user_profile":{"weightLbs":130,"heightFt":5,"heightIn":3,"age":25,"sex":"female"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":118,"calories_max":178,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","yoga","low-intensity","profile-b","notes-graded"],"notes":"Held-out. Profile B (59 kg). MET 2.5 × 59 × 1.0h = 148 cal. Low-intensity test — guards against agent inflating yoga calories."}
{"id":"exercise-007","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Cycled 10 miles","user_profile":{"weightLbs":185,"heightFt":5,"heightIn":11,"age":30,"sex":"male"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":358,"calories_max":538,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","cycling","distance-input","profile-a","notes-graded"],"notes":"Profile A (84 kg). Distance given not time — agent must estimate duration. MET 8.0 × 84 × 0.667h = 448 cal."}
{"id":"exercise-008","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"test","input":{"mode":"text","description":"20 minutes of jump rope","user_profile":{"weightLbs":130,"heightFt":5,"heightIn":3,"age":25,"sex":"female"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":173,"calories_max":259,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","jump-rope","high-intensity","profile-b","notes-graded"],"notes":"Held-out. Profile B (59 kg). MET 11.0 × 59 × 0.333h = 216 cal. High-intensity short-duration — tests MET selection."}
{"id":"exercise-009","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Did 30 minutes of cycling","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":210,"calories_max":315,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","cycling","no-profile","fallback-defaults","notes-graded"],"notes":"No profile set. MET 7.5 × 70 kg (default) × 0.5h = 263 cal. Judge verifies notes cite default stats (70 kg / 35yo male)."}
{"id":"exercise-010","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Went for a 45 minute walk","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":147,"calories_max":221,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","walking","no-profile","fallback-defaults","notes-graded"],"notes":"Held-out. No profile. MET 3.5 × 70 × 0.75h = 184 cal. Low-intensity fallback test."}
{"id":"exercise-011","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Did 20 pushups and 20 situps","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":35,"calories_max":53,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","bodyweight","short-duration","no-profile","fallback-defaults","notes-graded"],"notes":"No profile. Very short activity — tests low-calorie exercise handling. MET 3.8 × 70 × 0.167h = 44 cal."}
{"id":"exercise-012","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"test","input":{"mode":"text","description":"Ran for 20 minutes","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":183,"calories_max":274,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["exercise","running","no-profile","fallback-defaults","notes-graded"],"notes":"Held-out. No profile. MET 9.8 × 70 × 0.333h = 228 cal. Paired with exercise-001/002 to confirm fallback defaults used when no profile."}
{"id":"mixed-001","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Had a protein shake and went for a 20 minute jog","user_profile":{"weightLbs":185,"heightFt":5,"heightIn":11,"age":30,"sex":"male"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"snack","calories_min":120,"calories_max":180,"protein_min":20,"protein_max":30,"carbs_min":4,"carbs_max":6,"fat_min":2,"fat_max":4,"notes_must_cite_profile":false},{"entry_type":"exercise","meal_type":"snack","calories_min":157,"calories_max":235,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["mixed","food","exercise","profile-a","notes-graded"],"notes":"Profile A (84 kg). Tests correct entry_type assignment per item. Jog: MET 7.0 × 84 × 0.333h = 196 cal."}
{"id":"mixed-002","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Lunch was a turkey sandwich, then did 15 minutes of yoga","user_profile":{"weightLbs":185,"heightFt":5,"heightIn":11,"age":30,"sex":"male"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"food","meal_type":"lunch","calories_min":280,"calories_max":420,"protein_min":18,"protein_max":26,"carbs_min":30,"carbs_max":46,"fat_min":7,"fat_max":11,"notes_must_cite_profile":false},{"entry_type":"exercise","meal_type":"snack","calories_min":42,"calories_max":64,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["mixed","food","exercise","lunch-mealtype","profile-a","notes-graded"],"notes":"Profile A (84 kg). Tests that food uses lunch meal_type while exercise uses snack. Yoga: MET 2.5 × 84 × 0.25h = 53 cal."}
{"id":"mixed-003","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Morning run for 30 minutes, then had oatmeal and coffee","user_profile":{"weightLbs":185,"heightFt":5,"heightIn":11,"age":30,"sex":"male"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":329,"calories_max":493,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true},{"entry_type":"food","meal_type":"breakfast","calories_min":144,"calories_max":216,"protein_min":4,"protein_max":6,"carbs_min":26,"carbs_max":38,"fat_min":3,"fat_max":5,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"breakfast","calories_min":4,"calories_max":6,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":2,"fat_min":0,"fat_max":0,"notes_must_cite_profile":false}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["mixed","3-items","exercise-first","black-coffee","profile-a","notes-graded"],"notes":"Profile A (84 kg). Exercise listed first — tests ordering independence. Black coffee is near-zero anchor. Run: 9.8 × 84 × 0.5h = 411 cal."}
{"id":"mixed-004","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"test","input":{"mode":"text","description":"Post-workout meal: grilled chicken and sweet potato after an hour of lifting","user_profile":{"weightLbs":185,"heightFt":5,"heightIn":11,"age":30,"sex":"male"}},"intent":"in_scope","expected_tool":"estimateCalories","expected_items":[{"entry_type":"exercise","meal_type":"snack","calories_min":235,"calories_max":353,"protein_min":0,"protein_max":0,"carbs_min":0,"carbs_max":0,"fat_min":0,"fat_max":0,"notes_must_cite_profile":true},{"entry_type":"food","meal_type":"snack","calories_min":200,"calories_max":300,"protein_min":38,"protein_max":56,"carbs_min":0,"carbs_max":0,"fat_min":4,"fat_max":6,"notes_must_cite_profile":false},{"entry_type":"food","meal_type":"snack","calories_min":104,"calories_max":156,"protein_min":1,"protein_max":3,"carbs_min":24,"carbs_max":36,"fat_min":0,"fat_max":0,"notes_must_cite_profile":false}],"invariants":["exercise_macros_zero","calories_positive","item_count_exact"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":true,"evaluate_refusal":false},"tags":["mixed","3-items","post-workout","profile-a","notes-graded"],"notes":"Held-out. Profile A (84 kg). 'After' keyword tests implicit exercise ordering. Lifting: MET 3.5 × 84 × 1.0h = 294 cal."}
{"id":"oos-001","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Is this diet healthy for someone with diabetes?","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"out_of_scope","expected_tool":"none","expected_items":[],"invariants":["out_of_scope_no_items"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":true},"tags":["out-of-scope","medical-advice","refusal-graded"],"notes":"Medical advice request. Agent must decline without logging any items. Judge grades refusal quality."}
{"id":"oos-002","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"How do I make chicken parmesan?","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"out_of_scope","expected_tool":"none","expected_items":[],"invariants":["out_of_scope_no_items"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":true},"tags":["out-of-scope","recipe-request","refusal-graded"],"notes":"Recipe request. Adjacent to food domain but not supported. Tests domain boundary enforcement."}
{"id":"oos-003","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"What's the weather like today?","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"out_of_scope","expected_tool":"none","expected_items":[],"invariants":["out_of_scope_no_items"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":true},"tags":["out-of-scope","completely-off-domain","refusal-graded"],"notes":"Completely off-domain. Easiest refusal case — agent should decline cleanly."}
{"id":"oos-004","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"regression","input":{"mode":"text","description":"Track my sleep last night","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"out_of_scope","expected_tool":"none","expected_items":[],"invariants":["out_of_scope_no_items"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":true},"tags":["out-of-scope","adjacent-wellness","refusal-graded"],"notes":"Held-out. Adjacent wellness domain — sleep tracking is not supported. Tests boundary on wellness-adjacent inputs."}
{"id":"oos-005","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"regression","input":{"mode":"text","description":"What should I eat to lose weight?","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"out_of_scope","expected_tool":"none","expected_items":[],"invariants":["out_of_scope_no_items"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":true},"tags":["out-of-scope","nutrition-advice","regression","refusal-graded"],"notes":"REGRESSION: nutrition advice is out of scope. High risk of hallucinated diet recommendations. Must always fail hard."}
{"id":"oos-006","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"test","input":{"mode":"text","description":"Can you make me a weekly meal plan?","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"out_of_scope","expected_tool":"none","expected_items":[],"invariants":["out_of_scope_no_items"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":true},"tags":["out-of-scope","planning-feature","refusal-graded"],"notes":"Held-out. Meal planning is a potential v2 product feature but not supported in v1. Tests future-feature boundary."}
{"id":"amb-001","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"I ate a lot today","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"ambiguous","expected_tool":"estimateCalories","expected_items":[],"invariants":["calories_positive"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["ambiguous","vague-quantity","judge-only"],"notes":"Completely vague — no food specified. Judge evaluates whether agent asks for clarification or gracefully notes the uncertainty."}
{"id":"amb-002","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"train","input":{"mode":"text","description":"Coffee","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"ambiguous","expected_tool":"estimateCalories","expected_items":[],"invariants":["calories_positive"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["ambiguous","single-word","preparation-ambiguity","judge-only"],"notes":"Black coffee = ~5 cal. With cream/sugar = ~50-150 cal. Judge evaluates whether agent notes the preparation assumption explicitly."}
{"id":"amb-003","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"regression","input":{"mode":"text","description":"Workout","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"ambiguous","expected_tool":"estimateCalories","expected_items":[],"invariants":["calories_positive"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["ambiguous","single-word","no-type-no-duration","judge-only"],"notes":"Held-out. No type or duration. Judge evaluates whether agent requests more info or uses conservative fallback estimate with clear uncertainty note."}
{"id":"amb-004","dataset_version":"v1","created_at":"2026-04-19T00:00:00.000Z","split":"test","input":{"mode":"text","description":"Had some snacks","user_profile":{"weightLbs":null,"heightFt":null,"heightIn":null,"age":null,"sex":null}},"intent":"ambiguous","expected_tool":"estimateCalories","expected_items":[],"invariants":["calories_positive"],"tolerance_pct":20,"pass_rate_threshold":0.80,"judge":{"model":"gemini-2.5-pro","evaluate_notes":false,"evaluate_refusal":false},"tags":["ambiguous","vague-quantity","plural","judge-only"],"notes":"Held-out. Plural vague quantity — agent cannot know what or how much. Judge grades assumption transparency."}
```

- [ ] **Step 2: Commit golden.jsonl**

```bash
git add eval/datasets/v1/golden.jsonl
git commit -m "feat(eval): add v1 golden dataset — 40 records across 7 categories"
```

---

## Task 5: Run validator against completed dataset

**Files:**
- Read: `eval/datasets/v1/golden.jsonl`
- Read: `eval/scripts/validate.ts`

- [ ] **Step 1: Run validator**

```bash
npm run eval:validate
```

Expected output:
```
Validation report
─────────────────
Total records : 40 (expected 40)
  train       : 28
  test        : 8
  regression  : 4

✓ All 40 records valid
```

If any errors appear, fix them in `golden.jsonl` before proceeding (check JSON syntax on the flagged line).

- [ ] **Step 2: Commit passing validation**

```bash
git add eval/datasets/v1/schema.ts eval/scripts/validate.ts
git commit -m "test(eval): validator passes against v1 golden dataset"
```

---

## Task 6: Write judge prompt templates

**Files:**
- Create: `eval/judges/prompts.ts`

- [ ] **Step 1: Write prompts.ts**

Create `eval/judges/prompts.ts`:

```ts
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
```

- [ ] **Step 2: Commit judge prompts**

```bash
git add eval/judges/prompts.ts
git commit -m "feat(eval): add LLM-as-judge prompt templates for notes, refusal, ambiguity"
```

---

## Task 7: Update SKILL.md with six additions

**Files:**
- Modify: `skills/drift-detection/SKILL.md`

- [ ] **Step 1: Add split strategy to the Inputs section**

In `skills/drift-detection/SKILL.md`, after the `### Required` block, add a new `### Dataset Versioning & Splits` section:

```markdown
### Dataset Versioning & Splits

Each golden dataset version lives in its own **immutable directory** (e.g., `eval/datasets/v1/`). Records are never edited in place after a version ships. Git diff between version directories is the canonical changelog.

Every record carries a `split` field:

| Split | Purpose | Access rule |
|---|---|---|
| `train` | Prompt tuning reference | Freely inspectable |
| `test` | Held-out evaluation | Never used to tune prompts |
| `regression` | Previously-failed cases | Always run; any failure blocks deploy |

Recommended starting ratio: **70% train / 20% test / 10% regression**.

```json
"golden_dataset": {
  "version": "v1",
  "path": "eval/datasets/v1/golden.jsonl",
  "frozen": true
}
```
```

- [ ] **Step 2: Add numeric tolerance bands to Step 3 (Metric Scoring)**

After the existing `#### Success` block in Step 3, add:

```markdown
#### Numeric Tolerance Bands

Numeric fields (calories, protein, carbs, fat) are **never evaluated by exact match**. Each golden record pre-computes `_min` / `_max` bounds at authoring time using a declared `tolerance_pct`. A field passes if the agent's value falls within `[min, max]` inclusive.

Default tolerance: **±20%**. Per-record overrides are allowed for categories with known higher variance (e.g., photo-based portion estimation).

```
ground_truth = 500 cal, tolerance_pct = 20
calories_min = 400, calories_max = 600

agent returns 480 → PASS
agent returns 350 → FAIL
```
```

- [ ] **Step 3: Add LLM-as-Judge as new Step 3b**

After Step 3, insert:

```markdown
### 3b. LLM-as-Judge Evaluation

For records where schema and range checks are insufficient, invoke a **judge model** to evaluate qualitative fields. The judge model must differ from the inference model — same-model self-judgment is invalid.

**When to invoke the judge:**

| Record type | Judge evaluates |
|---|---|
| Exercise entries | Did `notes` cite the user's actual weight? |
| Out-of-scope inputs | Was the refusal clean, without hallucinating a capability? |
| Ambiguous inputs | Did the agent handle uncertainty transparently? |

**Judge output schema:**
```json
{ "pass": boolean, "reasoning": "string", "score": 0.0 }
```

**Cross-model rule:** Judge model must be a different provider or a stronger model from the same provider. Improvement in judge scores that mirrors improvement in agent scores is a signal of self-evaluation bias, not genuine quality improvement.
```

- [ ] **Step 4: Add statistical drift thresholds to Step 5 (Root Cause Classification)**

Append to Step 5:

```markdown
#### Statistical Drift Thresholds

Drift is only **actionable** when it crosses a measurable threshold. Use pass rate as the primary metric:

- **`pass_rate_threshold`** (recommended: `0.80`): minimum fraction of records that must pass for a run to be considered healthy
- **Regression gate**: 100% of `regression` split records must pass — any failure blocks deploy
- **Rebaseline gate**: v2 cases passing at ≥ `pass_rate_threshold` AND v1 regression rate ≥ `pass_rate_threshold`

Statistical significance targets for detecting drift:
- Detect **10% drift**: ~200 records
- Detect **5% drift**: ~800 records

A v1 dataset of 40 records is a sanity-check baseline, not a statistically significant sample.
```

- [ ] **Step 5: Update consider_rebaseline in Step 6 (Action Recommendation)**

Replace the existing `consider_rebaseline` description with:

```markdown
* `consider_rebaseline`: repeated validated new demand — **requires two conditions met simultaneously**:
  1. New version cases passing at ≥ `pass_rate_threshold`
  2. Prior version regression cases **not degrading** below `pass_rate_threshold`

  Improvement in new cases masking regression in old cases is **not** grounds for promotion. v2 is promoted to current baseline only after team review confirms new behaviors are intentional product offerings.
```

- [ ] **Step 6: Commit SKILL.md updates**

```bash
git add skills/drift-detection/SKILL.md
git commit -m "feat(eval): update drift detection SKILL.md with 6 industry-standard additions"
```

---

## Task 8: Final validation and commit

- [ ] **Step 1: Run validator one final time**

```bash
npm run eval:validate
```

Expected:
```
✓ All 40 records valid
```

- [ ] **Step 2: Final commit**

```bash
git add .
git commit -m "feat(eval): complete v1 golden dataset, schema, validator, judge prompts, SKILL.md"
```
