import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const INSTALLED_STORAGE_KEY = 'powerplay_app_installed';

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem(INSTALLED_STORAGE_KEY) === '1') return true;
  } catch {
    // ignore storage errors
  }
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

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const syncInstalled = () => {
      const standalone = detectStandalone();
      if (standalone) {
        try {
          window.localStorage.setItem(INSTALLED_STORAGE_KEY, '1');
        } catch {
          // ignore
        }
        setIsInstalled(true);
      }
    };
    syncInstalled();

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      // If browser explicitly offers install prompt, user hasn't installed in this profile yet
      try {
        window.localStorage.removeItem(INSTALLED_STORAGE_KEY);
      } catch {
        // ignore
      }
      setIsInstalled(false);
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      try {
        window.localStorage.setItem(INSTALLED_STORAGE_KEY, '1');
      } catch {
        // ignore
      }
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const standaloneMq = window.matchMedia?.('(display-mode: standalone)');
    const wcoMq = window.matchMedia?.('(display-mode: window-controls-overlay)');
    standaloneMq?.addEventListener?.('change', syncInstalled);
    wcoMq?.addEventListener?.('change', syncInstalled);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      standaloneMq?.removeEventListener?.('change', syncInstalled);
      wcoMq?.removeEventListener?.('change', syncInstalled);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      try {
        window.localStorage.setItem(INSTALLED_STORAGE_KEY, '1');
      } catch {
        // ignore
      }
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}
