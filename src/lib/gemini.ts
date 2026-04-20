import {
  GoogleGenerativeAI,
  SchemaType,
  type GenerationConfig,
  type Schema,
} from '@google/generative-ai';
import { z } from 'zod';
import type { EntryType, MealType, Sex } from './db';

export type UserProfile = {
  weightLbs: number | null;
  heightFt: number | null;
  heightIn: number | null;
  age: number | null;
  sex: Sex | null;
};

function buildProfileSection(profile: UserProfile): string {
  const parts: string[] = [];
  if (profile.age) parts.push(`Age: ${profile.age}`);
  if (profile.sex) parts.push(`Sex: ${profile.sex}`);
  if (profile.weightLbs) parts.push(`Weight: ${profile.weightLbs} lbs (${Math.round(profile.weightLbs * 0.453592)} kg)`);
  if (profile.heightFt !== null && profile.heightFt > 0) {
    const inches = profile.heightIn ?? 0;
    const totalIn = profile.heightFt * 12 + inches;
    const cm = Math.round(totalIn * 2.54);
    parts.push(`Height: ${profile.heightFt}'${inches}" (${cm} cm)`);
  }

  if (parts.length === 0) {
    return `USER PROFILE: Not set. Assume a typical adult (35 years old, male, 70 kg, 175 cm) for exercise calculations.`;
  }
  return `USER PROFILE (you MUST use these exact stats for all calculations — do not substitute defaults):\n${parts.join('\n')}`;
}

const BASE_SYSTEM_PROMPT = `You are a precise calorie and nutrition estimation assistant. The user will describe food they ate or exercise they performed.

CRITICAL RULES:
1. You MUST use the USER PROFILE stats provided below for ALL calorie calculations, especially exercise.
2. Exercise calorie burn depends heavily on body weight — always apply the user's actual weight.
3. For FOOD: estimate calories AND macronutrients (protein, carbs, fat) based on typical serving sizes and standard nutritional data.
4. For EXERCISE: calculate calories burned using MET values and the user's actual weight in kg. Set protein, carbs, fat to 0.
5. If multiple items are mentioned, return each as a separate entry.
6. Always return calories as a positive number regardless of food or exercise.

Return a JSON object with an array of items. Each item must have:
- description: the food item or exercise name (string)
- calories: estimated calories as a positive integer (number)
- protein: protein in grams (number, 0 for exercise)
- carbs: carbohydrates in grams (number, 0 for exercise)
- fat: fat in grams (number, 0 for exercise)
- entryType: "food" or "exercise" (string)
- mealType: "breakfast", "lunch", "dinner", or "snack" for food; use "snack" for exercise (string)
- quantity: serving quantity (number)
- unit: unit of measurement like "g", "ml", "cup", "piece", "minutes" (string)
- notes: 1-2 sentences explaining exactly how you calculated the calories, citing the user's stats where applicable (string)`;

const PHOTO_SYSTEM_PROMPT = `You are a precise food analysis assistant with vision capabilities. Analyze the food image provided and identify all food items visible.

CRITICAL RULES:
1. Only include food items actually visible in the image — do not invent items.
2. Estimate portion sizes using visual context: plate/bowl size, utensils, surrounding objects, hands for scale.
3. Calculate macronutrients (protein, carbs, fat) using standard nutritional databases.
4. All photo entries are food — set entryType to "food" for every item.
5. If you cannot confidently identify a food item, make your best estimate and note the uncertainty.

Return a JSON object with an array of items. Each item must have:
- description: the food item name (string)
- calories: estimated calories as a positive integer (number)
- protein: protein in grams (number)
- carbs: carbohydrates in grams (number)
- fat: fat in grams (number)
- entryType: "food" (string)
- mealType: "breakfast", "lunch", "dinner", or "snack" — infer from the food shown (string)
- quantity: serving quantity (number)
- unit: unit like "g", "oz", "cup", "piece", "slice" (string)
- notes: 1-2 sentences describing what you see and how you estimated the calories and macros (string)`;

const RESPONSE_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    items: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          description: { type: SchemaType.STRING },
          calories: { type: SchemaType.NUMBER },
          protein: { type: SchemaType.NUMBER },
          carbs: { type: SchemaType.NUMBER },
          fat: { type: SchemaType.NUMBER },
          entryType: { type: SchemaType.STRING },
          mealType: { type: SchemaType.STRING },
          quantity: { type: SchemaType.NUMBER },
          unit: { type: SchemaType.STRING },
          notes: { type: SchemaType.STRING },
        },
        required: ['description', 'calories', 'protein', 'carbs', 'fat', 'entryType', 'mealType', 'quantity', 'unit', 'notes'],
      },
    },
  },
  required: ['items'],
};

const AICalorieItemSchema = z.object({
  description: z.string(),
  calories: z.number().positive(),
  protein: z.number().min(0),
  carbs: z.number().min(0),
  fat: z.number().min(0),
  entryType: z.enum(['food', 'exercise']),
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  quantity: z.number().positive(),
  unit: z.string(),
  notes: z.string(),
});

const AICalorieResultSchema = z.object({
  items: z.array(AICalorieItemSchema),
});

export type AICalorieItem = z.infer<typeof AICalorieItemSchema>;
export type AICalorieResult = z.infer<typeof AICalorieResultSchema>;

export type PendingLogEntry = {
  tempId: string;
  foodName: string;
  calories: number;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  entryType: EntryType;
  mealType: MealType;
  quantity: number;
  unit: string;
  notes: string | null;
};

function makeModel(apiKey: string) {
  const genAI = new GoogleGenerativeAI(apiKey);
  const generationConfig: GenerationConfig = {
    responseMimeType: 'application/json',
    responseSchema: RESPONSE_SCHEMA,
  };
  return genAI.getGenerativeModel({ model: 'gemini-2.5-flash', generationConfig });
}

export async function estimateCalories(
  apiKey: string,
  description: string,
  userProfile: UserProfile,
): Promise<AICalorieResult> {
  const model = makeModel(apiKey);
  const profileSection = buildProfileSection(userProfile);
  const systemPrompt = BASE_SYSTEM_PROMPT + '\n\n' + profileSection;

  const result = await model.generateContent(systemPrompt + '\n\nUser input: ' + description);

  const text = result.response.text();
  const raw = JSON.parse(text) as unknown;
  return AICalorieResultSchema.parse(raw);
}

export async function analyzeFoodPhoto(
  apiKey: string,
  imageBase64: string,
  mimeType: string,
  userProfile: UserProfile,
): Promise<AICalorieResult> {
  const model = makeModel(apiKey);
  const profileSection = buildProfileSection(userProfile);
  const systemPrompt = PHOTO_SYSTEM_PROMPT + '\n\n' + profileSection;

  const result = await model.generateContent([
    { text: systemPrompt },
    { inlineData: { mimeType, data: imageBase64 } },
  ]);

  const text = result.response.text();
  const raw = JSON.parse(text) as unknown;
  return AICalorieResultSchema.parse(raw);
}
