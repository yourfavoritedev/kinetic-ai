import { useState } from 'react';
import { nanoid } from 'nanoid';
import { db, type MealType, type EntryType } from '../../../lib/db';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';

type Props = {
  date: string;
  onSaved: () => void;
  initialFoodName?: string;
  initialCalories?: number;
};

export function ManualEntryForm({ date, onSaved, initialFoodName = '', initialCalories = 0 }: Props) {
  const [foodName, setFoodName] = useState(initialFoodName);
  const [calories, setCalories] = useState(initialCalories > 0 ? String(initialCalories) : '');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('serving');
  const [mealType, setMealType] = useState<MealType>('snack');
  const [entryType, setEntryType] = useState<EntryType>('food');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!foodName.trim() || !calories) return;

    setSaving(true);
    try {
      await db.logs.add({
        id: nanoid(),
        date,
        mealType,
        entryType,
        foodName: foodName.trim(),
        calories: Math.abs(parseInt(calories, 10)),
        protein: null,
        carbs: null,
        fat: null,
        quantity: parseFloat(quantity) || 1,
        unit: unit.trim() || 'serving',
        foodId: null,
        notes: null,
        createdAt: new Date().toISOString(),
      });
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <h3 className="font-semibold">Manual Entry</h3>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setEntryType('food')}
          className={`flex-1 rounded-lg border py-2 text-sm font-medium transition-colors ${entryType === 'food' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground'}`}
        >
          Food
        </button>
        <button
          type="button"
          onClick={() => setEntryType('exercise')}
          className={`flex-1 rounded-lg border py-2 text-sm font-medium transition-colors ${entryType === 'exercise' ? 'border-orange-500 bg-orange-500 text-white' : 'border-border bg-background text-muted-foreground'}`}
        >
          Exercise
        </button>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-muted-foreground" htmlFor="food-name">
          {entryType === 'food' ? 'Food name' : 'Exercise name'}
        </label>
        <Input
          id="food-name"
          placeholder={entryType === 'food' ? 'e.g. Chicken breast' : 'e.g. Running'}
          value={foodName}
          onChange={(e) => setFoodName(e.target.value)}
          required
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="calories">
            Calories (kcal)
          </label>
          <Input
            id="calories"
            type="number"
            min="1"
            placeholder="0"
            value={calories}
            onChange={(e) => setCalories(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="meal-type">
            {entryType === 'food' ? 'Meal' : 'Category'}
          </label>
          <select
            id="meal-type"
            className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            value={mealType}
            onChange={(e) => setMealType(e.target.value as MealType)}
          >
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="dinner">Dinner</option>
            <option value="snack">Snack</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="quantity">
            Quantity
          </label>
          <Input
            id="quantity"
            type="number"
            min="0.1"
            step="0.1"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="unit">
            Unit
          </label>
          <Input
            id="unit"
            placeholder="serving"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          />
        </div>
      </div>

      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={saving} className="flex-1">
          {saving ? 'Saving…' : 'Save Entry'}
        </Button>
      </div>
    </form>
  );
}
