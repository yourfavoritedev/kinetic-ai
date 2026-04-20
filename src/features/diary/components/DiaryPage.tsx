import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Trash2, Plus, Flame } from 'lucide-react';
import { db, type LogEntry, type MealType } from '../../../lib/db';
import { ManualEntryForm } from '../../foods/components/ManualEntryForm';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Button } from '../../../components/ui/button';
import { cn } from '../../../lib/utils';

function formatToday(): string {
  return new Date().toISOString().split('T')[0] ?? new Date().toLocaleDateString('en-CA');
}

const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const MEAL_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};

function CalorieProgressBar({
  consumed,
  burned,
  goal,
}: {
  consumed: number;
  burned: number;
  goal: number;
}) {
  const net = consumed - burned;
  const pct = goal > 0 ? Math.min((net / goal) * 100, 100) : 0;
  const over = net > goal;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">{net} kcal net</span>
        <span className="text-muted-foreground">Goal: {goal} kcal</span>
      </div>
      <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            'h-full rounded-full transition-all',
            over ? 'bg-destructive' : 'bg-primary',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{consumed} eaten</span>
        {burned > 0 && <span>−{burned} burned</span>}
        <span>{Math.max(goal - net, 0)} remaining</span>
      </div>
    </div>
  );
}

function EntryRow({ entry, onDelete }: { entry: LogEntry; onDelete: (id: string) => void }) {
  const hasMacros = entry.protein !== null || entry.carbs !== null || entry.fat !== null;
  return (
    <li className="flex items-center justify-between py-2">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium">{entry.foodName}</span>
        <span className="text-xs text-muted-foreground">
          {entry.quantity} {entry.unit}
          {hasMacros && (
            <span className="ml-1">
              {entry.protein !== null && `· P ${Math.round(entry.protein)}g`}
              {entry.carbs !== null && ` C ${Math.round(entry.carbs)}g`}
              {entry.fat !== null && ` F ${Math.round(entry.fat)}g`}
            </span>
          )}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">{entry.calories} kcal</span>
        <button
          type="button"
          onClick={() => onDelete(entry.id)}
          className="rounded p-1 text-muted-foreground hover:text-destructive"
          aria-label={`Delete ${entry.foodName}`}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </li>
  );
}

function MealGroup({
  meal,
  entries,
  onDelete,
}: {
  meal: MealType;
  entries: LogEntry[];
  onDelete: (id: string) => void;
}) {
  const total = entries.reduce((sum, e) => sum + e.calories, 0);

  return (
    <Card>
      <CardHeader className="pb-2 pt-4">
        <CardTitle className="flex items-center justify-between text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <span>{MEAL_LABELS[meal]}</span>
          <span>{total} kcal</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="pb-3">
        <ul className="flex flex-col divide-y divide-border">
          {entries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} onDelete={onDelete} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function ExerciseSection({
  entries,
  onDelete,
}: {
  entries: LogEntry[];
  onDelete: (id: string) => void;
}) {
  const total = entries.reduce((sum, e) => sum + e.calories, 0);

  return (
    <Card className="border-orange-200 dark:border-orange-900/40">
      <CardHeader className="pb-2 pt-4">
        <CardTitle className="flex items-center justify-between text-sm font-semibold uppercase tracking-wide text-orange-600 dark:text-orange-400">
          <span className="flex items-center gap-1.5">
            <Flame className="size-3.5" />
            Exercise
          </span>
          <span>−{total} kcal</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="pb-3">
        <ul className="flex flex-col divide-y divide-border">
          {entries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} onDelete={onDelete} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function DiaryPage() {
  const today = formatToday();
  const [showForm, setShowForm] = useState(false);

  const settings = useLiveQuery(() => db.settings.get('default'));
  const entries = useLiveQuery(
    () => db.logs.where('date').equals(today).sortBy('createdAt'),
    [today],
  );

  const goal = settings?.dailyGoalKcal ?? 2000;
  const foodCalories =
    entries?.filter((e) => e.entryType === 'food').reduce((s, e) => s + e.calories, 0) ?? 0;
  const exerciseCalories =
    entries?.filter((e) => e.entryType === 'exercise').reduce((s, e) => s + e.calories, 0) ?? 0;

  async function handleDelete(id: string) {
    await db.logs.delete(id);
  }

  const allEntries = entries ?? [];
  const foodEntries = allEntries.filter((e) => e.entryType === 'food');
  const exerciseEntries = allEntries.filter((e) => e.entryType === 'exercise');

  const entriesByMeal: Record<MealType, LogEntry[]> = {
    breakfast: [],
    lunch: [],
    dinner: [],
    snack: [],
  };
  for (const entry of foodEntries) {
    entriesByMeal[entry.mealType].push(entry);
  }

  const mealsWithEntries = MEAL_ORDER.filter((meal) => entriesByMeal[meal].length > 0);

  return (
    <div className="flex flex-col gap-4 p-4 pb-24">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">
          {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        </h1>
        <Button size="sm" variant="outline" onClick={() => setShowForm((v) => !v)}>
          <Plus className="size-4" />
          Add
        </Button>
      </div>

      <CalorieProgressBar consumed={foodCalories} burned={exerciseCalories} goal={goal} />

      {showForm && (
        <ManualEntryForm
          date={today}
          onSaved={() => setShowForm(false)}
        />
      )}

      {mealsWithEntries.length === 0 && exerciseEntries.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-12 text-center text-muted-foreground">
          <p className="text-sm">Nothing logged today yet.</p>
          <p className="text-xs">Use the + button or the AI tab to add entries.</p>
        </div>
      )}

      {mealsWithEntries.map((meal) => (
        <MealGroup
          key={meal}
          meal={meal}
          entries={entriesByMeal[meal]}
          onDelete={(id) => void handleDelete(id)}
        />
      ))}

      {exerciseEntries.length > 0 && (
        <ExerciseSection
          entries={exerciseEntries}
          onDelete={(id) => void handleDelete(id)}
        />
      )}
    </div>
  );
}
