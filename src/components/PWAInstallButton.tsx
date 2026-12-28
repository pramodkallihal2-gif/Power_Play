import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, ExternalLink, FileDown, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);

  useEffect(() => {
    if (isInstalled) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('install') === '1') {
      if (isInstallable) {
        install().catch(() => {});
      } else {
        setShowModal(true);
      }
    }
  }, [isInstallable, isInstalled, install]);

  if (isInstalled) return null;

  const standaloneUrl = `${window.location.origin}/?install=1`;
  const isInIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowModal(true);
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
                    <h3 className="text-base font-bold text-white">Download POWERPLAY App</h3>
                    <p className="text-[11px] text-slate-300">Runs as its own standalone app window</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="p-1 text-slate-300 hover:text-white rounded-lg"
                  aria-label="Close download options"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3">
                <a
                  href="/api/download/powerplay-app.html"
                  download="POWERPLAY-App.html"
                  onClick={() => setShowModal(false)}
                  className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-slate-950 font-bold text-sm transition-all"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <FileDown className="w-4 h-4 shrink-0" />
                    <span>Direct Download App File</span>
                  </span>
                  <span className="text-[10px] font-mono uppercase bg-slate-950/15 px-2 py-0.5 rounded">.html</span>
                </a>

                <a
                  href={standaloneUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setShowModal(false)}
                  className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#0F192D] border border-cyan-400/45 hover:bg-cyan-500/20 text-cyan-100 font-semibold text-sm transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Download className="w-4 h-4 text-cyan-300 shrink-0" />
                    <span>Open Full App Installer (Android / Desktop)</span>
                  </span>
                  <ExternalLink className="w-4 h-4 text-cyan-300 shrink-0" />
                </a>
              </div>

              <div className="rounded-xl bg-[#0E172A] border border-slate-700 p-3.5 text-xs text-slate-200 space-y-1.5 leading-relaxed">
                {isIOS ? (
                  <>
                    <p className="font-semibold text-cyan-200">On iPhone / iPad (Safari):</p>
                    <p>1. Open the installer link above in Safari.</p>
                    <p>2. Tap <strong className="text-white">Share</strong> → <strong className="text-white">Add to Home Screen</strong>.</p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold text-cyan-200">
                      {isInIframe
                        ? 'Direct OS install works outside the preview frame:'
                        : 'Install as a real Desktop / Android App:'}
                    </p>
                    <p>
                      Click <strong className="text-white">Open Full App Installer</strong> above for the native <strong className="text-white">Install POWERPLAY</strong> popup. Once installed, this Download button automatically hides.
                    </p>
                  </>
                )}
              </div>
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
        <span>{isInstallable ? 'Install App' : 'Download App'}</span>
      </button>

      {modalPortal}
    </>
  );
}
