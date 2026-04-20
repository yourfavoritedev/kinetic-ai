import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Eye, EyeOff, Download } from 'lucide-react';
import { db, type Settings, type Sex } from '../../../lib/db';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';

function SettingsForm({ initialSettings }: { initialSettings: Settings }) {
  const [displayName, setDisplayName] = useState(initialSettings.displayName);
  const [dailyGoal, setDailyGoal] = useState(String(initialSettings.dailyGoalKcal));
  const [geminiKey, setGeminiKey] = useState(initialSettings.geminiApiKey);
  const [showKey, setShowKey] = useState(false);
  // Body profile
  const [weightLbs, setWeightLbs] = useState(
    initialSettings.weightLbs !== null ? String(initialSettings.weightLbs) : '',
  );
  const [heightFt, setHeightFt] = useState(
    initialSettings.heightFt !== null ? String(initialSettings.heightFt) : '',
  );
  const [heightIn, setHeightIn] = useState(
    initialSettings.heightIn !== null ? String(initialSettings.heightIn) : '',
  );
  const [age, setAge] = useState(
    initialSettings.age !== null ? String(initialSettings.age) : '',
  );
  const [sex, setSex] = useState<Sex | ''>(initialSettings.sex ?? '');
  const [saved, setSaved] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await db.settings.update('default', {
      displayName: displayName.trim() || 'Me',
      dailyGoalKcal: parseInt(dailyGoal, 10) || 2000,
      geminiApiKey: geminiKey.trim(),
      weightLbs: weightLbs ? parseFloat(weightLbs) : null,
      heightFt: heightFt ? parseInt(heightFt, 10) : null,
      heightIn: heightIn ? parseInt(heightIn, 10) : null,
      age: age ? parseInt(age, 10) : null,
      sex: sex !== '' ? sex : null,
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function handleExport() {
    const logs = await db.logs.toArray();
    const csv = [
      ['Date', 'Meal', 'Type', 'Food', 'Calories', 'Quantity', 'Unit', 'Notes'].join(','),
      ...logs.map((l) =>
        [
          l.date,
          l.mealType,
          l.entryType,
          `"${l.foodName}"`,
          l.calories,
          l.quantity,
          l.unit,
          l.notes ? `"${l.notes}"` : '',
        ].join(','),
      ),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `calorie-log-${new Date().toISOString().split('T')[0] ?? 'export'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-5">
        {/* Body profile */}
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Body Profile
          </h2>
          <p className="text-xs text-muted-foreground">
            Used automatically in AI calorie estimates — no need to repeat this each time you ask.
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium" htmlFor="age">
                Age
              </label>
              <Input
                id="age"
                type="number"
                min="10"
                max="120"
                placeholder="e.g. 32"
                value={age}
                onChange={(e) => setAge(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium" htmlFor="sex">
                Sex
              </label>
              <select
                id="sex"
                className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                value={sex}
                onChange={(e) => setSex(e.target.value as Sex | '')}
              >
                <option value="">Prefer not to say</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium" htmlFor="weight">
              Weight (lbs)
            </label>
            <Input
              id="weight"
              type="number"
              min="50"
              max="700"
              step="0.1"
              placeholder="e.g. 175"
              value={weightLbs}
              onChange={(e) => setWeightLbs(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium">Height</label>
            <div className="flex items-center gap-2">
              <Input
                id="height-ft"
                type="number"
                min="3"
                max="8"
                placeholder="ft"
                value={heightFt}
                onChange={(e) => setHeightFt(e.target.value)}
                className="w-20"
              />
              <span className="text-sm text-muted-foreground">ft</span>
              <Input
                id="height-in"
                type="number"
                min="0"
                max="11"
                placeholder="in"
                value={heightIn}
                onChange={(e) => setHeightIn(e.target.value)}
                className="w-20"
              />
              <span className="text-sm text-muted-foreground">in</span>
            </div>
          </div>
        </div>

        <div className="border-t border-border" />

        {/* App settings */}
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            App Settings
          </h2>

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium" htmlFor="display-name">
              Display Name
            </label>
            <Input
              id="display-name"
              placeholder="Me"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium" htmlFor="daily-goal">
              Daily Calorie Goal
            </label>
            <Input
              id="daily-goal"
              type="number"
              min="500"
              max="10000"
              value={dailyGoal}
              onChange={(e) => setDailyGoal(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium" htmlFor="gemini-key">
              Gemini API Key
            </label>
            <p className="text-xs text-muted-foreground">
              Required for AI calorie estimation. Get a free key at{' '}
              <span className="font-mono text-primary">aistudio.google.com</span>. Stored locally on
              your device.
            </p>
            <div className="relative">
              <Input
                id="gemini-key"
                type={showKey ? 'text' : 'password'}
                placeholder="AIza…"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={showKey ? 'Hide key' : 'Show key'}
              >
                {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>
        </div>

        <Button type="submit" className="self-start">
          {saved ? 'Saved!' : 'Save Settings'}
        </Button>
      </form>

      <div className="border-t border-border pt-4">
        <h2 className="mb-3 font-semibold">Data</h2>
        <Button variant="outline" onClick={() => void handleExport()} className="w-full">
          <Download className="mr-2 size-4" />
          Export Logs as CSV
        </Button>
      </div>

      <div className="border-t border-border pt-4">
        <h2 className="mb-1 font-semibold text-destructive">Danger Zone</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          This will permanently delete all logged entries. This action cannot be undone.
        </p>
        <Button
          variant="destructive"
          size="sm"
          onClick={async () => {
            if (confirm('Delete all log entries? This cannot be undone.')) {
              await db.logs.clear();
            }
          }}
        >
          Clear All Logs
        </Button>
      </div>
    </>
  );
}

export function SettingsPage() {
  const settings = useLiveQuery(() => db.settings.get('default'));

  return (
    <div className="flex flex-col gap-6 p-4 pb-24">
      <h1 className="text-xl font-bold">Settings</h1>
      {settings ? (
        <SettingsForm key={settings.id} initialSettings={settings} />
      ) : (
        <p className="text-sm text-muted-foreground">Loading…</p>
      )}
    </div>
  );
}
