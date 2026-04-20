import Dexie, { type EntityTable } from 'dexie';

export type EntryType = 'food' | 'exercise';
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export type FoodItem = {
  id: string;
  barcode: string;
  name: string;
  kcalPer100g: number;
  servingSizeG: number;
  brand: string;
};

export type Sex = 'male' | 'female' | 'other';

export type LogEntry = {
  id: string;
  date: string; // ISO date: YYYY-MM-DD
  mealType: MealType;
  entryType: EntryType;
  foodName: string;
  calories: number; // always positive; exercise entries are subtracted in UI
  protein: number | null; // grams
  carbs: number | null; // grams
  fat: number | null; // grams
  quantity: number;
  unit: string;
  foodId: string | null; // null for AI-estimated or manually entered items
  notes: string | null; // AI explanation of the estimate
  createdAt: string; // ISO datetime
};

export type Settings = {
  id: 'default';
  dailyGoalKcal: number;
  displayName: string;
  geminiApiKey: string;
  weightLbs: number | null;
  heightFt: number | null;
  heightIn: number | null;
  age: number | null;
  sex: Sex | null;
};

class CalorieTrackerDatabase extends Dexie {
  foods!: EntityTable<FoodItem, 'id'>;
  logs!: EntityTable<LogEntry, 'id'>;
  settings!: EntityTable<Settings, 'id'>;

  constructor() {
    super('CalorieTrackerDB');
    this.version(1).stores({
      foods: 'id, barcode, name',
      logs: 'id, date, mealType, entryType, createdAt',
      settings: 'id',
    });
  }
}

export const db = new CalorieTrackerDatabase();

export async function ensureDefaultSettings(): Promise<void> {
  const existing = await db.settings.get('default');
  if (!existing) {
    await db.settings.add({
      id: 'default',
      dailyGoalKcal: 2000,
      displayName: 'Me',
      geminiApiKey: '',
      weightLbs: null,
      heightFt: null,
      heightIn: null,
      age: null,
      sex: null,
    });
  }
}
