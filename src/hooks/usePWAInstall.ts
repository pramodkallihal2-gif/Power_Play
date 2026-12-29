import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

// Module-level singleton capture so beforeinstallprompt is NEVER missed if it fires
// before React mounts PWAInstallButton (and stays synced across sidebar + header buttons).
let cachedPrompt: BeforeInstallPromptEvent | null = null;
let installedInSession = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) fn();
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (installedInSession) return true;
  const nav = window.navigator as unknown as { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (document.referrer?.startsWith('android-app://')) return true;

  const modes = [
    '(display-mode: standalone)',
    '(display-mode: minimal-ui)',
    '(display-mode: fullscreen)',
    '(display-mode: window-controls-overlay)',
  ];
  return modes.some((q) => {
    try {
      return window.matchMedia(q).matches;
    } catch {
      return false;
    }
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    cachedPrompt = e as BeforeInstallPromptEvent;
    installedInSession = false;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    installedInSession = true;
    cachedPrompt = null;
    notifyListeners();
  });
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => cachedPrompt);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);

  useEffect(() => {
    const sync = () => {
      setDeferredPrompt(cachedPrompt);
      setIsInstalled(detectStandalone());
    };
    listeners.add(sync);
    sync();

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));
    setIsAndroid(/android/.test(ua));

    const standaloneMq = window.matchMedia?.('(display-mode: standalone)');
    const wcoMq = window.matchMedia?.('(display-mode: window-controls-overlay)');
    standaloneMq?.addEventListener?.('change', sync);
    wcoMq?.addEventListener?.('change', sync);

    return () => {
      listeners.delete(sync);
      standaloneMq?.removeEventListener?.('change', sync);
      wcoMq?.removeEventListener?.('change', sync);
    };
  }, []);

  const install = useCallback(async () => {
    const promptEvent = cachedPrompt ?? deferredPrompt;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        installedInSession = true;
        cachedPrompt = null;
        notifyListeners();
        return true;
      }
      // Browser consumes the prompt after one call; wait for a fresh event if dismissed
      cachedPrompt = null;
      notifyListeners();
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt]);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
    install,
  };
}
