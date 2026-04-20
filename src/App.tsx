import { Suspense, lazy, useEffect } from 'react';
import { Routes, Route } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { IOSInstallBanner } from './components/IOSInstallBanner';
import { ensureDefaultSettings } from './lib/db';

const DiaryPage = lazy(() =>
  import('./features/diary/components/DiaryPage').then((m) => ({ default: m.DiaryPage })),
);
const AILogPage = lazy(() =>
  import('./features/ai/components/AILogPage').then((m) => ({ default: m.AILogPage })),
);
const ScanPage = lazy(() =>
  import('./features/scanner/components/ScanPage').then((m) => ({ default: m.ScanPage })),
);
const HistoryPage = lazy(() =>
  import('./features/history/components/HistoryPage').then((m) => ({ default: m.HistoryPage })),
);
const SettingsPage = lazy(() =>
  import('./features/settings/components/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  })),
);

function PageLoader() {
  return (
    <div className="flex h-screen items-center justify-center">
      <div className="size-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>
  );
}

export function App() {
  useEffect(() => {
    void ensureDefaultSettings();
  }, []);

  return (
    <>
      <IOSInstallBanner />
      <main className="min-h-screen">
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<DiaryPage />} />
            <Route path="/log" element={<AILogPage />} />
            <Route path="/scan" element={<ScanPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </Suspense>
      </main>
      <BottomNav />
    </>
  );
}
