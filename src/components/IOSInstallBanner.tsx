import { useState } from 'react';
import { X, Share } from 'lucide-react';

function isIOS(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isInStandaloneMode(): boolean {
  return 'standalone' in window.navigator && (window.navigator as { standalone?: boolean }).standalone === true;
}

function hasSeenBanner(): boolean {
  return localStorage.getItem('ios-install-banner-dismissed') === 'true';
}

export function IOSInstallBanner() {
  const [show, setShow] = useState(
    () => isIOS() && !isInStandaloneMode() && !hasSeenBanner(),
  );

  function dismiss() {
    localStorage.setItem('ios-install-banner-dismissed', 'true');
    setShow(false);
  }

  if (!show) return null;

  return (
    <div className="fixed bottom-16 left-4 right-4 z-50 rounded-xl border border-border bg-card p-4 shadow-lg">
      <button
        type="button"
        onClick={dismiss}
        className="absolute right-3 top-3 rounded p-1 text-muted-foreground hover:text-foreground"
        aria-label="Dismiss"
      >
        <X className="size-4" />
      </button>
      <p className="pr-6 text-sm font-medium">Install on your iPhone</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Tap{' '}
        <Share className="inline size-3.5 align-text-bottom" />{' '}
        then &ldquo;Add to Home Screen&rdquo; for the full app experience.
      </p>
    </div>
  );
}
