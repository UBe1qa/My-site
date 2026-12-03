import { useEffect, useRef } from 'react';

/**
 * While `open` is true, one extra history entry exists so the phone back button / back gesture
 * closes the open panel instead of leaving the app. Closing the panel in the UI removes the entry.
 */
export function useBackClose(open: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const token = `ml-${Date.now()}`;
    try {
      window.history.pushState({ ...(window.history.state ?? {}), mlOverlay: token }, '');
    } catch {
      return;
    }
    let popped = false;
    const onPop = () => {
      popped = true;
      onBackRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!popped && window.history.state?.mlOverlay === token) window.history.back();
    };
  }, [open]);
}
