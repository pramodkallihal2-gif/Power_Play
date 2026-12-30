import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useVoice } from '../context/VoiceContext.tsx';

export function GlobalVoiceDock({
  currentPath,
  onNavigate,
}: {
  currentPath: string;
  onNavigate: (path: string) => void;
}) {
  const { dbUser } = useAuth();
  const {
    availableRoom,
    activeRoom,
    joined,
    connecting,
    muted,
    participants,
    voiceError,
    leavePrompt,
    lastNotice,
    requestJoin,
    requestLeave,
    confirmLeave,
    confirmSwitch,
    confirmNavigateLeave,
    confirmNavigateKeep,
    cancelPrompt,
    toggleMute,
    reconnect,
    dismissNotice,
  } = useVoice();
  const [showList, setShowList] = useState(false);

  if (!dbUser) return null;

  const displayRoom = activeRoom ?? availableRoom;
  const showDock = Boolean(displayRoom || lastNotice || voiceError || leavePrompt);
  if (!showDock) return null;

  const isOutsideReturnPath = Boolean(
    joined && activeRoom && !currentPath.startsWith(activeRoom.returnPath.split('?')[0]),
  );

  return (
    <>
      <div className="sticky top-14 lg:top-16 z-20 px-2 sm:px-6 lg:px-8 pt-2">
        <div className="max-w-[1360px] mx-auto space-y-2">
          {/* Primary Compact Sticky Voice Bar */}
          {displayRoom && (
            <div
              className={`rounded-xl border backdrop-blur-xl px-3 py-2 sm:px-4 sm:py-2.5 shadow-[0_8px_28px_rgba(0,0,0,0.35)] transition-colors ${
                joined
                  ? 'bg-[#0C2626]/95 border-emerald-400/50 text-white'
                  : 'bg-[#101D35]/95 border-cyan-500/30 text-slate-100'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span
                    className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                      joined
                        ? muted
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/25 text-emerald-300'
                        : 'bg-cyan-500/15 text-cyan-300'
                    }`}
                  >
                    <Radio className={`w-3.5 h-3.5 ${joined && !muted ? 'animate-pulse' : ''}`} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold truncate leading-tight">
                      {displayRoom.label}
                    </p>
                    <p className="text-[11px] text-slate-300 truncate leading-tight">
                      {joined
                        ? muted
                          ? 'Connected · Mic muted'
                          : 'Live mic ON · stays connected across tabs'
                        : `${participants.length} joined · Connect anytime`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowList((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 min-h-[38px] rounded-lg bg-[#0F192D] border border-cyan-500/30 hover:border-cyan-400/60 text-cyan-200 text-[11px] font-semibold whitespace-nowrap active:scale-95 transition-transform"
                    aria-label="Show speakers"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span className="tabular-nums">{participants.length}</span>
                    {showList ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>

                  {isOutsideReturnPath && activeRoom && (
                    <button
                      type="button"
                      onClick={() => onNavigate(activeRoom.returnPath)}
                      className="hidden sm:inline-flex items-center gap-1 px-2.5 min-h-[38px] rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-[11px] font-semibold whitespace-nowrap"
                    >
                      <span>Back</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {!joined ? (
                    <button
                      type="button"
                      disabled={connecting}
                      onClick={() => requestJoin(displayRoom)}
                      className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[38px] rounded-lg bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap active:scale-95 transition-all"
                    >
                      <Mic className="w-3.5 h-3.5" />
                      <span>{connecting ? 'Connecting...' : 'Connect Mic'}</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={toggleMute}
                        aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                        className={`inline-flex items-center gap-1 px-2.5 sm:px-3 min-h-[38px] rounded-lg text-xs font-bold whitespace-nowrap border active:scale-95 transition-all ${
                          muted
                            ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                            : 'bg-white/10 border-white/20 text-white hover:bg-white/15'
                        }`}
                      >
                        {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                        <span className="hidden sm:inline">{muted ? 'Unmute' : 'Mute'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={requestLeave}
                        className="inline-flex items-center gap-1 px-2.5 sm:px-3 min-h-[38px] rounded-lg text-xs font-bold whitespace-nowrap border bg-red-500/20 border-red-400/45 text-red-200 hover:bg-red-500/30 active:scale-95 transition-all"
                      >
                        <PhoneOff className="w-3.5 h-3.5" />
                        <span>Leave</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Expandable live speaker roster */}
              {showList && (
                <div className="mt-2 pt-2.5 border-t border-white/15">
                  {participants.length === 0 ? (
                    <p className="text-xs text-slate-300">
                      No one is on the mic yet. Tap Connect Mic to start talking.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto">
                      {participants.map((p) => (
                        <div
                          key={p.userId}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0F192D] border border-cyan-500/20"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                                p.muted
                                  ? 'bg-slate-700 text-slate-300'
                                  : 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50'
                              }`}
                            >
                              {p.displayName.trim().slice(0, 1).toUpperCase() || '?'}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">
                                {p.displayName} {p.userId === dbUser.id ? '(You)' : ''}
                              </p>
                              <p className="text-[10px] text-slate-400">
                                {p.muted ? 'Muted' : 'Speaking live'}
                              </p>
                            </div>
                          </div>
                          {p.muted ? (
                            <MicOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                          ) : (
                            <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0 animate-pulse" />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {voiceError && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-red-500/15 border border-red-400/35 px-3 py-1.5 text-[11px] text-red-200">
                  <span>{voiceError}</span>
                  <button type="button" onClick={dismissNotice} className="p-0.5 hover:text-white shrink-0">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Disconnect / Leave Reminder Banner with One-Tap Reconnect */}
          {lastNotice && !joined && (
            <div
              className={`rounded-xl border px-3 py-2 sm:px-4 flex flex-wrap items-center justify-between gap-2 text-xs shadow-lg ${
                lastNotice.kind === 'disconnected'
                  ? 'bg-amber-950/95 border-amber-400/50 text-amber-100'
                  : 'bg-[#13203A]/95 border-cyan-500/35 text-slate-100'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 ${
                    lastNotice.kind === 'disconnected' ? 'text-amber-300' : 'text-cyan-300'
                  }`}
                />
                <span className="truncate">{lastNotice.message}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={reconnect}
                  className="inline-flex items-center gap-1 px-3 min-h-[34px] rounded-lg bg-[#0D6E4F] hover:bg-emerald-500 text-white text-xs font-bold whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reconnect</span>
                </button>
                <button
                  type="button"
                  onClick={dismissNotice}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
                  aria-label="Dismiss voice reminder"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* In-app Voice Leave / Switch / Leave-Tournament Reminder Modal */}
      {leavePrompt && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Voice connection reminder"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#101D35] border border-cyan-500/35 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-300" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-white">
                  {leavePrompt.type === 'leave'
                    ? 'Leave Voice Connection?'
                    : leavePrompt.type === 'switch'
                      ? 'Switch Voice Channel?'
                      : 'You Are Still Connected to Voice'}
                </h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  {leavePrompt.type === 'leave'
                    ? `Reminder: you are currently connected to ${activeRoom?.label ?? 'voice chat'}. Disconnecting will mute you from other team owners until you rejoin.`
                    : leavePrompt.type === 'switch'
                      ? `You are talking in ${activeRoom?.label ?? 'your current room'}. Switching will disconnect that mic and join ${leavePrompt.target.label}.`
                      : `You are leaving the tournament while connected to ${activeRoom?.label ?? 'voice chat'}. Do you want to stay on the mic while browsing or disconnect?`}
                </p>
              </div>
            </div>

            {leavePrompt.type === 'leave' && (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={cancelPrompt}
                  className="min-h-[46px] px-4 rounded-xl border border-slate-600 bg-slate-800/80 hover:bg-slate-700 text-white text-sm font-semibold"
                >
                  Stay Connected
                </button>
                <button
                  type="button"
                  onClick={confirmLeave}
                  className="min-h-[46px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold"
                >
                  Leave Voice
                </button>
              </div>
            )}

            {leavePrompt.type === 'switch' && (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={cancelPrompt}
                  className="min-h-[46px] px-4 rounded-xl border border-slate-600 bg-slate-800/80 hover:bg-slate-700 text-white text-sm font-semibold"
                >
                  Stay Here
                </button>
                <button
                  type="button"
                  onClick={confirmSwitch}
                  className="min-h-[46px] px-4 rounded-xl bg-[#0D6E4F] hover:bg-emerald-500 text-white text-sm font-bold"
                >
                  Switch Channel
                </button>
              </div>
            )}

            {leavePrompt.type === 'navigate' && (
              <div className="flex flex-col sm:grid sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={confirmNavigateKeep}
                  className="min-h-[46px] px-4 rounded-xl bg-[#0D6E4F] hover:bg-emerald-500 text-white text-sm font-bold sm:col-span-2"
                >
                  Keep Talking &amp; Continue
                </button>
                <button
                  type="button"
                  onClick={confirmNavigateLeave}
                  className="min-h-[46px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold"
                >
                  Leave Voice &amp; Go
                </button>
                <button
                  type="button"
                  onClick={cancelPrompt}
                  className="min-h-[46px] px-4 rounded-xl border border-slate-600 bg-slate-800/80 hover:bg-slate-700 text-white text-sm font-semibold"
                >
                  Stay in Tournament
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
