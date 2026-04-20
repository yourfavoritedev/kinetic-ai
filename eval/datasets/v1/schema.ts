import { z } from 'zod';

export const UserProfileSchema = z.object({
  weightLbs: z.number().nullable(),
  heightFt: z.number().nullable(),
  heightIn: z.number().nullable(),
  age: z.number().nullable(),
  sex: z.enum(['male', 'female']).nullable(),
});

export type UserProfile = z.infer<typeof UserProfileSchema>;

export const ExpectedItemSchema = z.object({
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

export type ExpectedItem = z.infer<typeof ExpectedItemSchema>;

export const JudgeConfigSchema = z.object({
  model: z.literal('gemini-2.5-pro'),
  evaluate_notes: z.boolean(),
  evaluate_refusal: z.boolean(),
});

export type JudgeConfig = z.infer<typeof JudgeConfigSchema>;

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
