import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Download, ExternalLink, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);
  const [copied, setCopied] = useState(false);

  // If the user opened ?install=1 in a top-level tab, show the real install modal with
  // a user-gesture button (browsers block calling deferredPrompt.prompt() inside useEffect).
  useEffect(() => {
    if (isInstalled) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('install') === '1') {
      setShowModal(true);
    }
  }, [isInstalled]);

  // Close the modal cleanly once the native app install completes.
  useEffect(() => {
    if (isInstalled && showModal) {
      setShowModal(false);
    }
  }, [isInstalled, showModal]);

  if (isInstalled) return null;

  const appOriginUrl = `${window.location.origin}/`;
  const isInIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) setShowModal(true);
      return;
    }
    setShowModal(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appOriginUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const modalPortal =
    showModal && typeof document !== 'undefined'
      ? createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-md rounded-2xl bg-[#15233E] border-2 border-cyan-400/45 p-6 space-y-5 shadow-[0_24px_60px_rgba(0,0,0,0.8)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500/30 to-emerald-500/30 border border-cyan-400/45 flex items-center justify-center">
                    <Smartphone className="w-5 h-5 text-cyan-200" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white">Install POWERPLAY App</h3>
                    <p className="text-[11px] text-slate-300">Installs as its own standalone app window</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="p-1 text-slate-300 hover:text-white rounded-lg"
                  aria-label="Close install dialog"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isInstallable ? (
                <button
                  type="button"
                  onClick={async () => {
                    const accepted = await install();
                    if (accepted) setShowModal(false);
                  }}
                  className="w-full flex items-center justify-center gap-2.5 p-3.5 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-slate-950 font-bold text-sm transition-all cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Install POWERPLAY Now</span>
                </button>
              ) : isInIframe ? (
                <div className="space-y-3">
                  <div className="rounded-xl bg-amber-500/10 border border-amber-400/40 p-3.5 text-xs text-amber-100 leading-relaxed">
                    Your browser blocks app installation inside a preview frame. Open POWERPLAY directly in Chrome, Edge, or Safari to install the real standalone app.
                  </div>
                  <a
                    href={`${appOriginUrl}?install=1`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-slate-950 font-bold text-sm transition-all"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <ExternalLink className="w-4 h-4 shrink-0" />
                      <span>Open in Browser to Install</span>
                    </span>
                  </a>
                </div>
              ) : (
                <div className="rounded-xl bg-[#0E172A] border border-cyan-500/25 p-4 text-xs text-slate-200 space-y-2.5 leading-relaxed">
                  {isIOS ? (
                    <>
                      <p className="font-semibold text-cyan-200">Install on iPhone / iPad (Safari):</p>
                      <p>1. Tap the <strong className="text-white">Share</strong> button at the bottom of Safari.</p>
                      <p>2. Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.</p>
                      <p>3. Tap <strong className="text-white">Add</strong> to launch POWERPLAY full screen.</p>
                    </>
                  ) : isAndroid ? (
                    <>
                      <p className="font-semibold text-cyan-200">Install on Android (Chrome):</p>
                      <p>1. Tap the <strong className="text-white">⋮ menu</strong> in the top-right corner of Chrome.</p>
                      <p>2. Tap <strong className="text-white">Install app</strong> (or <strong className="text-white">Add to Home screen</strong>).</p>
                      <p>3. Confirm <strong className="text-white">Install</strong> — POWERPLAY will appear in your app drawer.</p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold text-cyan-200">Install on Desktop (Chrome / Edge):</p>
                      <p>
                        1. Look at the right side of the browser address bar and click the{' '}
                        <strong className="text-white">Install POWERPLAY (⊕)</strong> icon.
                      </p>
                      <p>
                        2. Or open the <strong className="text-white">⋮ menu</strong> →{' '}
                        <strong className="text-white">Cast, save, and share</strong> →{' '}
                        <strong className="text-white">Install POWERPLAY</strong>.
                      </p>
                    </>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={handleCopyUrl}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[#0F192D] border border-slate-700 hover:border-cyan-400/45 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-cyan-300" />}
                <span>{copied ? 'App URL Copied' : 'Copy Direct App URL'}</span>
              </button>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
          compact
            ? 'px-3 py-1.5 text-xs bg-cyan-500/15 text-cyan-200 border border-cyan-400/40 hover:bg-cyan-500/25'
            : 'w-full py-2 px-3 text-xs bg-gradient-to-r from-cyan-500/15 to-emerald-500/15 text-cyan-200 border border-cyan-400/35 hover:border-cyan-300/60 hover:text-white'
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install App</span>
      </button>

      {modalPortal}
    </>
  );
}
