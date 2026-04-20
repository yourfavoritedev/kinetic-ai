import { useState, useRef, useEffect } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import type { IScannerControls } from '@zxing/browser';
import { NotFoundException } from '@zxing/library';
import { nanoid } from 'nanoid';
import { ScanLine, Camera, X } from 'lucide-react';
import { lookupBarcode } from '../../../lib/api';
import { db, type MealType } from '../../../lib/db';
import { ManualEntryForm } from '../../foods/components/ManualEntryForm';
import { Button } from '../../../components/ui/button';

function formatToday(): string {
  return new Date().toISOString().split('T')[0] ?? new Date().toLocaleDateString('en-CA');
}

type ScanState = 'idle' | 'scanning' | 'found' | 'not-found' | 'error';

export function ScanPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const [scanState, setScanState] = useState<ScanState>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [scannedFood, setScannedFood] = useState<{
    name: string;
    kcalPer100g: number;
    servingSizeG: number;
  } | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  function stopScanner() {
    if (controlsRef.current) {
      controlsRef.current.stop();
      controlsRef.current = null;
    }
  }

  useEffect(() => {
    return () => stopScanner();
  }, []);

  async function startScanning() {
    setScanState('scanning');
    setErrorMsg('');
    setScannedFood(null);
    setSavedMsg('');

    try {
      const reader = new BrowserMultiFormatReader();

      const controls = await reader.decodeFromVideoDevice(
        undefined,
        videoRef.current ?? undefined,
        async (result, err) => {
          if (result) {
            stopScanner();
            const barcode = result.getText();
            setScanState('found');

            const food = await lookupBarcode(barcode);
            if (!food) {
              setScanState('not-found');
              return;
            }

            // Save food to local cache by barcode to avoid duplicates
            const byBarcode = await db.foods.where('barcode').equals(barcode).first();
            if (!byBarcode) {
              await db.foods.add(food);
            }

            setScannedFood({
              name: food.name,
              kcalPer100g: food.kcalPer100g,
              servingSizeG: food.servingSizeG,
            });
          }

          if (err && !(err instanceof NotFoundException)) {
            stopScanner();
            setScanState('error');
            setErrorMsg(err instanceof Error ? err.message : 'Camera error');
          }
        },
      );

      controlsRef.current = controls;
    } catch (err) {
      stopScanner();
      setScanState('error');
      setErrorMsg(err instanceof Error ? err.message : 'Failed to access camera');
    }
  }

  async function quickSave(mealType: MealType) {
    if (!scannedFood) return;
    const calories = Math.round((scannedFood.kcalPer100g * scannedFood.servingSizeG) / 100);

    await db.logs.add({
      id: nanoid(),
      date: formatToday(),
      mealType,
      entryType: 'food',
      foodName: scannedFood.name,
      calories,
      protein: null,
      carbs: null,
      fat: null,
      quantity: scannedFood.servingSizeG,
      unit: 'g',
      foodId: null,
      notes: null,
      createdAt: new Date().toISOString(),
    });

    setSavedMsg(`Saved ${scannedFood.name} (${calories} kcal) to ${mealType}!`);
    setScannedFood(null);
    setScanState('idle');
  }

  return (
    <div className="flex flex-col gap-4 p-4 pb-24">
      <h1 className="text-xl font-bold">Barcode Scanner</h1>

      {scanState === 'idle' && !showManual && (
        <div className="flex flex-col items-center gap-4 py-8">
          <div className="rounded-full bg-muted p-6">
            <ScanLine className="size-12 text-muted-foreground" />
          </div>
          <p className="text-center text-sm text-muted-foreground">
            Scan a food barcode to quickly look up nutrition info.
          </p>
          <Button onClick={() => void startScanning()} className="w-full max-w-xs">
            <Camera className="mr-2 size-4" />
            Start Camera
          </Button>
          <Button variant="outline" onClick={() => setShowManual(true)} className="w-full max-w-xs">
            Enter Manually
          </Button>
        </div>
      )}

      {scanState === 'scanning' && (
        <div className="flex flex-col gap-3">
          <div className="relative overflow-hidden rounded-xl bg-black">
            <video
              ref={videoRef}
              className="w-full"
              playsInline
              muted
              autoPlay
              style={{ minHeight: 240 }}
            />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="size-48 rounded-lg border-2 border-white/70" />
            </div>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              stopScanner();
              setScanState('idle');
            }}
          >
            <X className="mr-2 size-4" />
            Cancel
          </Button>
        </div>
      )}

      {scanState === 'not-found' && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <p className="text-muted-foreground">Product not found in database.</p>
          <Button onClick={() => setScanState('idle')}>Try Again</Button>
          <Button variant="outline" onClick={() => setShowManual(true)}>
            Enter Manually
          </Button>
        </div>
      )}

      {scanState === 'error' && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <p className="text-sm text-destructive">{errorMsg || 'Camera error'}</p>
          <Button onClick={() => setScanState('idle')}>Try Again</Button>
        </div>
      )}

      {scannedFood && scanState === 'found' && (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
          <h2 className="font-semibold">{scannedFood.name}</h2>
          <p className="text-sm text-muted-foreground">
            {scannedFood.kcalPer100g} kcal / 100g · Serving: {scannedFood.servingSizeG}g ≈{' '}
            {Math.round((scannedFood.kcalPer100g * scannedFood.servingSizeG) / 100)} kcal
          </p>
          <p className="text-xs font-medium text-muted-foreground">Add to meal:</p>
          <div className="grid grid-cols-2 gap-2">
            {(['breakfast', 'lunch', 'dinner', 'snack'] as MealType[]).map((meal) => (
              <Button
                key={meal}
                variant="outline"
                size="sm"
                onClick={() => void quickSave(meal)}
                className="capitalize"
              >
                {meal}
              </Button>
            ))}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setScannedFood(null);
              setScanState('idle');
            }}
          >
            Cancel
          </Button>
        </div>
      )}

      {savedMsg && (
        <div className="rounded-lg border border-green-500/50 bg-green-500/10 px-4 py-3 text-sm text-green-700 dark:text-green-400">
          {savedMsg}
        </div>
      )}

      {showManual && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Manual Entry</h2>
            <button
              type="button"
              onClick={() => setShowManual(false)}
              className="text-sm text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
          </div>
          <ManualEntryForm
            date={formatToday()}
            initialFoodName={scannedFood?.name ?? ''}
            initialCalories={
              scannedFood
                ? Math.round((scannedFood.kcalPer100g * scannedFood.servingSizeG) / 100)
                : 0
            }
            onSaved={() => {
              setShowManual(false);
              setSavedMsg('Entry saved!');
            }}
          />
        </div>
      )}
    </div>
  );
}
