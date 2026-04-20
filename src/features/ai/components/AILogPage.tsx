import { useState, useRef } from 'react';
import { nanoid } from 'nanoid';
import { Loader2, Sparkles, Check, Trash2, Plus, Info, Camera, ImageIcon, X, Type } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { estimateCalories, analyzeFoodPhoto, type PendingLogEntry, type UserProfile } from '../../../lib/gemini';
import { db } from '../../../lib/db';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { cn } from '../../../lib/utils';

type EntryType = 'food' | 'exercise';
type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
type Mode = 'text' | 'photo';

function formatToday(): string {
  return new Date().toISOString().split('T')[0] ?? new Date().toLocaleDateString('en-CA');
}

function compressImage(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const MAX = 1024;
      let { width, height } = img;
      if (width > MAX || height > MAX) {
        if (width > height) {
          height = Math.round((height * MAX) / width);
          width = MAX;
        } else {
          width = Math.round((width * MAX) / height);
          height = MAX;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('Canvas not supported')); return; }
      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const base64 = dataUrl.split(',')[1] ?? '';
      resolve({ base64, mimeType: 'image/jpeg' });
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Failed to load image')); };
    img.src = objectUrl;
  });
}

function MacroChips({ protein, carbs, fat }: { protein: number; carbs: number; fat: number }) {
  return (
    <div className="flex gap-2 text-xs">
      <span className="rounded-full bg-blue-100 px-2 py-0.5 font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
        P {Math.round(protein)}g
      </span>
      <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
        C {Math.round(carbs)}g
      </span>
      <span className="rounded-full bg-rose-100 px-2 py-0.5 font-medium text-rose-700 dark:bg-rose-900/30 dark:text-rose-400">
        F {Math.round(fat)}g
      </span>
    </div>
  );
}

export function AILogPage() {
  const [mode, setMode] = useState<Mode>('text');

  // Text mode state
  const [input, setInput] = useState('');

  // Photo mode state
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [photoData, setPhotoData] = useState<{ base64: string; mimeType: string } | null>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // Shared state
  const [pending, setPending] = useState<PendingLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const settings = useLiveQuery(() => db.settings.get('default'));
  const apiKey = settings?.geminiApiKey ?? '';

  const userProfile: UserProfile = {
    weightLbs: settings?.weightLbs ?? null,
    heightFt: settings?.heightFt ?? null,
    heightIn: settings?.heightIn ?? null,
    age: settings?.age ?? null,
    sex: settings?.sex ?? null,
  };

  function switchMode(next: Mode) {
    setMode(next);
    setPending([]);
    setError(null);
    setSaved(false);
  }

  function mapItems(result: Awaited<ReturnType<typeof estimateCalories>>): PendingLogEntry[] {
    return result.items.map((item) => ({
      tempId: nanoid(),
      foodName: item.description,
      calories: item.calories,
      protein: item.protein > 0 ? item.protein : null,
      carbs: item.carbs > 0 ? item.carbs : null,
      fat: item.fat > 0 ? item.fat : null,
      entryType: item.entryType as EntryType,
      mealType: item.mealType as MealType,
      quantity: item.quantity,
      unit: item.unit,
      notes: item.notes,
    }));
  }

  async function handleEstimate() {
    if (!input.trim()) return;
    if (!apiKey) { setError('Please add your Gemini API key in Settings first.'); return; }

    setLoading(true);
    setError(null);
    setSaved(false);

    try {
      const result = await estimateCalories(apiKey, input, userProfile);
      setPending(mapItems(result));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to estimate calories.');
    } finally {
      setLoading(false);
    }
  }

  async function handlePhotoFile(file: File) {
    setError(null);
    setSaved(false);
    setPending([]);
    if (previewUrl) URL.revokeObjectURL(previewUrl);

    const preview = URL.createObjectURL(file);
    setPreviewUrl(preview);

    try {
      const compressed = await compressImage(file);
      setPhotoData(compressed);
    } catch {
      setError('Failed to process image. Please try another photo.');
      setPreviewUrl(null);
    }
  }

  function clearPhoto() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPhotoData(null);
    setPending([]);
    setError(null);
  }

  async function handleAnalyzePhoto() {
    if (!photoData) return;
    if (!apiKey) { setError('Please add your Gemini API key in Settings first.'); return; }

    setLoading(true);
    setError(null);
    setSaved(false);

    try {
      const result = await analyzeFoodPhoto(apiKey, photoData.base64, photoData.mimeType, userProfile);
      setPending(mapItems(result));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze photo.');
    } finally {
      setLoading(false);
    }
  }

  function updatePending(tempId: string, field: keyof PendingLogEntry, value: string | number) {
    setPending((prev) =>
      prev.map((item) =>
        item.tempId === tempId ? { ...item, [field]: value } : item,
      ),
    );
  }

  function removePending(tempId: string) {
    setPending((prev) => prev.filter((item) => item.tempId !== tempId));
  }

  async function handleSaveAll() {
    if (pending.length === 0) return;

    const today = formatToday();
    const now = new Date().toISOString();

    await db.logs.bulkAdd(
      pending.map((item) => ({
        id: nanoid(),
        date: today,
        mealType: item.mealType,
        entryType: item.entryType,
        foodName: item.foodName,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        quantity: item.quantity,
        unit: item.unit,
        foodId: null,
        notes: item.notes,
        createdAt: now,
      })),
    );

    setPending([]);
    setInput('');
    clearPhoto();
    setSaved(true);
  }

  const hasPending = pending.length > 0;

  return (
    <div className="flex flex-col gap-4 p-4 pb-24">
      {/* Mode toggle */}
      <div className="flex rounded-lg border border-input bg-muted/40 p-1 gap-1">
        <button
          type="button"
          onClick={() => switchMode('text')}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
            mode === 'text' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Type className="size-3.5" />
          Text
        </button>
        <button
          type="button"
          onClick={() => switchMode('photo')}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
            mode === 'photo' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Camera className="size-3.5" />
          Photo
        </button>
      </div>

      {/* Text mode */}
      {mode === 'text' && (
        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium text-foreground" htmlFor="ai-input">
            Describe what you ate or your workout
          </label>
          <textarea
            id="ai-input"
            className={cn(
              'w-full rounded-lg border border-input bg-background px-3 py-2 text-sm',
              'placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring',
              'min-h-[100px] resize-none',
            )}
            placeholder="e.g. 'I had a bowl of oatmeal with berries and a coffee for breakfast' or 'I ran for 30 minutes'"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
          />
          <Button
            onClick={() => void handleEstimate()}
            disabled={loading || !input.trim()}
            className="self-end"
          >
            {loading ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                Estimating…
              </>
            ) : (
              <>
                <Sparkles className="mr-2 size-4" />
                Estimate Calories
              </>
            )}
          </Button>
        </div>
      )}

      {/* Photo mode */}
      {mode === 'photo' && (
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium text-foreground">Take or choose a photo of your meal</p>

          {/* Hidden file inputs */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void handlePhotoFile(f); e.target.value = ''; }}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void handlePhotoFile(f); e.target.value = ''; }}
          />

          {!previewUrl ? (
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => cameraInputRef.current?.click()}
                disabled={loading}
              >
                <Camera className="mr-2 size-4" />
                Camera
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => galleryInputRef.current?.click()}
                disabled={loading}
              >
                <ImageIcon className="mr-2 size-4" />
                Gallery
              </Button>
            </div>
          ) : (
            <div className="relative overflow-hidden rounded-xl border border-border">
              <img
                src={previewUrl}
                alt="Food preview"
                className="max-h-72 w-full object-cover"
              />
              {!loading && (
                <button
                  type="button"
                  onClick={clearPhoto}
                  className="absolute right-2 top-2 rounded-full bg-black/60 p-1 text-white hover:bg-black/80"
                  aria-label="Remove photo"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
          )}

          {photoData && !hasPending && (
            <Button
              onClick={() => void handleAnalyzePhoto()}
              disabled={loading}
            >
              {loading ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Analyzing…
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 size-4" />
                  Analyze Photo
                </>
              )}
            </Button>
          )}
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Saved confirmation */}
      {saved && (
        <div className="rounded-lg border border-green-500/50 bg-green-500/10 px-4 py-3 text-sm text-green-700 dark:text-green-400">
          Entries saved to today&apos;s diary!
        </div>
      )}

      {/* Review cards */}
      {hasPending && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Review Estimates</h2>
            <Button size="sm" onClick={() => void handleSaveAll()}>
              <Check className="mr-1 size-4" />
              Save All ({pending.length})
            </Button>
          </div>

          {pending.map((item) => (
            <Card key={item.tempId}>
              <CardHeader className="pb-2 pt-4">
                <CardTitle className="flex items-center justify-between text-base">
                  <span className="flex-1">{item.foodName}</span>
                  <div className="flex items-center gap-1">
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-xs font-medium',
                        item.entryType === 'food'
                          ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                          : 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400',
                      )}
                    >
                      {item.entryType}
                    </span>
                    <button
                      type="button"
                      onClick={() => removePending(item.tempId)}
                      className="ml-1 rounded p-1 text-muted-foreground hover:text-destructive"
                      aria-label="Remove"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 pb-4">
                {item.notes && (
                  <div className="flex gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    <span>{item.notes}</span>
                  </div>
                )}

                {item.entryType === 'food' && item.protein !== null && item.carbs !== null && item.fat !== null && (
                  <MacroChips protein={item.protein} carbs={item.carbs} fat={item.fat} />
                )}

                <div className="flex flex-wrap gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-muted-foreground">Calories</label>
                    <input
                      type="number"
                      min="1"
                      className="w-24 rounded border border-input bg-background px-2 py-1 text-sm"
                      value={item.calories}
                      onChange={(e) =>
                        updatePending(item.tempId, 'calories', parseInt(e.target.value, 10) || 0)
                      }
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-muted-foreground">Quantity</label>
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      className="w-20 rounded border border-input bg-background px-2 py-1 text-sm"
                      value={item.quantity}
                      onChange={(e) =>
                        updatePending(item.tempId, 'quantity', parseFloat(e.target.value) || 1)
                      }
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-muted-foreground">Unit</label>
                    <input
                      type="text"
                      className="w-20 rounded border border-input bg-background px-2 py-1 text-sm"
                      value={item.unit}
                      onChange={(e) => updatePending(item.tempId, 'unit', e.target.value)}
                    />
                  </div>
                  {item.entryType === 'food' && (
                    <div className="flex flex-col gap-1">
                      <label className="text-xs text-muted-foreground">Meal</label>
                      <select
                        className="rounded border border-input bg-background px-2 py-1 text-sm"
                        value={item.mealType}
                        onChange={(e) => updatePending(item.tempId, 'mealType', e.target.value)}
                      >
                        <option value="breakfast">Breakfast</option>
                        <option value="lunch">Lunch</option>
                        <option value="dinner">Dinner</option>
                        <option value="snack">Snack</option>
                      </select>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}

          <Button variant="outline" onClick={() => void handleSaveAll()} className="w-full">
            <Plus className="mr-2 size-4" />
            Save All to Diary
          </Button>
        </div>
      )}

      {/* Empty state */}
      {!loading && !hasPending && !saved && (
        <div className="flex flex-col items-center gap-2 py-12 text-center text-muted-foreground">
          {mode === 'text' ? (
            <>
              <Sparkles className="size-8 opacity-40" />
              <p className="text-sm">Describe your meal or workout above and let AI estimate the calories.</p>
            </>
          ) : (
            <>
              <Camera className="size-8 opacity-40" />
              <p className="text-sm">Take a photo of your food and AI will estimate calories and macros.</p>
            </>
          )}
          {!apiKey && (
            <p className="text-xs text-destructive">
              No Gemini API key set — go to Settings to add one.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
