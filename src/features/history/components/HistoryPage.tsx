import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../lib/db';
import { cn } from '../../../lib/utils';

function getLast30Days(): string[] {
  const days: string[] = [];
  for (let i = 0; i < 30; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const iso = d.toISOString().split('T')[0];
    if (iso) days.push(iso);
  }
  return days;
}

function formatDateLabel(isoDate: string): string {
  const date = new Date(isoDate + 'T00:00:00');
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function isToday(isoDate: string): boolean {
  return isoDate === (new Date().toISOString().split('T')[0] ?? '');
}

export function HistoryPage() {
  const days = getLast30Days();

  const allEntries = useLiveQuery(() =>
    db.logs.where('date').anyOf(days).toArray(),
  );

  const settings = useLiveQuery(() => db.settings.get('default'));
  const goal = settings?.dailyGoalKcal ?? 2000;

  // Aggregate by date
  type DaySummary = {
    date: string;
    foodCalories: number;
    exerciseCalories: number;
    net: number;
    entryCount: number;
  };

  const daySummaries: DaySummary[] = days.map((date) => {
    const dayEntries = allEntries?.filter((e) => e.date === date) ?? [];
    const foodCalories = dayEntries
      .filter((e) => e.entryType === 'food')
      .reduce((s, e) => s + e.calories, 0);
    const exerciseCalories = dayEntries
      .filter((e) => e.entryType === 'exercise')
      .reduce((s, e) => s + e.calories, 0);
    return {
      date,
      foodCalories,
      exerciseCalories,
      net: foodCalories - exerciseCalories,
      entryCount: dayEntries.length,
    };
  });

  const maxNet = Math.max(...daySummaries.map((d) => Math.max(d.net, 0)), goal);

  return (
    <div className="flex flex-col gap-4 p-4 pb-24">
      <h1 className="text-xl font-bold">30-Day History</h1>

      <div className="flex items-center gap-4 text-xs text-muted-foreground">
        <div className="flex items-center gap-1">
          <div className="size-3 rounded-sm bg-primary" />
          Under goal
        </div>
        <div className="flex items-center gap-1">
          <div className="size-3 rounded-sm bg-destructive" />
          Over goal
        </div>
        <div className="flex items-center gap-1">
          <div className="size-3 rounded-sm border border-dashed border-muted-foreground" />
          No data
        </div>
      </div>

      <div className="flex flex-col gap-1">
        {daySummaries.map((day) => {
          const barPct = maxNet > 0 ? (Math.max(day.net, 0) / maxNet) * 100 : 0;
          const over = day.net > goal;
          const empty = day.entryCount === 0;

          return (
            <div key={day.date} className="flex items-center gap-3">
              <span className={cn('w-24 text-xs', isToday(day.date) ? 'font-semibold text-primary' : 'text-muted-foreground')}>
                {isToday(day.date) ? 'Today' : formatDateLabel(day.date)}
              </span>
              <div className="relative flex-1">
                <div className="h-6 w-full overflow-hidden rounded-sm bg-muted">
                  {!empty && (
                    <div
                      className={cn(
                        'h-full rounded-sm',
                        over ? 'bg-destructive/70' : 'bg-primary/70',
                      )}
                      style={{ width: `${barPct}%` }}
                    />
                  )}
                  {/* Goal line */}
                  <div
                    className="absolute top-0 h-full border-l-2 border-foreground/20"
                    style={{ left: `${(goal / maxNet) * 100}%` }}
                  />
                </div>
              </div>
              <span className={cn('w-16 text-right text-xs font-medium', empty ? 'text-muted-foreground' : over ? 'text-destructive' : '')}>
                {empty ? '—' : `${day.net} kcal`}
              </span>
            </div>
          );
        })}
      </div>

      {daySummaries.every((d) => d.entryCount === 0) && (
        <div className="py-12 text-center text-sm text-muted-foreground">
          No entries logged yet. Start tracking in the Diary tab!
        </div>
      )}
    </div>
  );
}
