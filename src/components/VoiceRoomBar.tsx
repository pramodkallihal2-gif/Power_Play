import { useState } from 'react';
import { ChevronDown, ChevronUp, Mic, MicOff, PhoneOff, Radio, Users } from 'lucide-react';
import { useVoice } from '../context/VoiceContext.tsx';

interface VoiceRoomBarProps {
  room: string;
  label: string;
  userId: number;
  displayName: string;
  tournamentId?: number;
  returnPath?: string;
  tone?: 'dark' | 'light';
}

export function VoiceRoomBar({
  room,
  label,
  userId,
  displayName,
  tournamentId = 0,
  returnPath,
  tone = 'dark',
}: VoiceRoomBarProps) {
  const {
    activeRoom,
    joined,
    connecting,
    muted,
    participants,
    voiceError,
    requestJoin,
    requestLeave,
    toggleMute,
  } = useVoice();
  const [showList, setShowList] = useState(false);

  const isThisRoomActive = joined && activeRoom?.room === room;
  const isDark = tone === 'dark';

  const handleJoin = () => {
    requestJoin({
      room,
      label,
      tournamentId,
      returnPath: returnPath ?? `${window.location.pathname}${window.location.search}`,
      displayName,
    });
  };

  return (
    <div
      className={`rounded-xl px-3.5 py-3 border flex flex-col gap-2 ${
        isDark
          ? 'bg-white/5 border-white/10 text-white'
          : 'bg-[#142038] border-cyan-500/20 text-slate-100'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Radio
            className={`w-4 h-4 shrink-0 ${
              isThisRoomActive ? 'text-emerald-400 animate-pulse' : 'text-slate-400'
            }`}
          />
          <div className="min-w-0">
            <p className={`text-xs font-semibold truncate ${isDark ? 'text-white' : 'text-slate-100'}`}>
              {label}
            </p>
            <p className={`text-[11px] truncate ${isDark ? 'text-slate-300' : 'text-slate-400'}`}>
              {isThisRoomActive
                ? muted
                  ? 'Connected · mic muted'
                  : 'Connected · live mic active'
                : joined && activeRoom
                  ? `Currently in ${activeRoom.label}`
                  : 'Tap Join Voice to connect mic'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isThisRoomActive && (
            <button
              type="button"
              onClick={() => setShowList((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-[#0F192D] border border-cyan-500/30 hover:border-cyan-400/60 text-cyan-200 text-xs font-semibold whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Speakers ({participants.length})</span>
              {showList ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}

          {!isThisRoomActive ? (
            <button
              type="button"
              disabled={connecting}
              onClick={handleJoin}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Mic className="w-3.5 h-3.5" />
              {connecting ? 'Connecting...' : joined ? 'Switch to Room' : 'Join Voice'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleMute}
                className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg text-xs font-semibold whitespace-nowrap border ${
                  muted
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-white/10 border-white/20 text-white hover:bg-white/15'
                }`}
              >
                {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {muted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={requestLeave}
                className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg text-xs font-semibold whitespace-nowrap border bg-red-500/20 border-red-400/40 text-red-200 hover:bg-red-500/30"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                Leave
              </button>
            </>
          )}
        </div>
      </div>

      {showList && isThisRoomActive && (
        <div className="mt-1 pt-2.5 border-t border-cyan-500/20">
          {participants.length === 0 ? (
            <p className="text-xs text-slate-400">Waiting for other speakers to join.</p>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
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
                    <p className="text-xs font-semibold text-white truncate">
                      {p.displayName} {p.userId === userId ? '(You)' : ''}
                    </p>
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
        <p className={`text-[11px] ${isDark ? 'text-red-300' : 'text-red-400'}`}>{voiceError}</p>
      )}
    </div>
  );
}
