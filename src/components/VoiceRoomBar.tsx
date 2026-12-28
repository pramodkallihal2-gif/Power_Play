import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Mic, MicOff, PhoneOff, Radio, Users } from 'lucide-react';

interface VoiceParticipant {
  userId: number;
  displayName: string;
  muted: boolean;
}

interface VoiceRoomBarProps {
  room: string;
  label: string;
  userId: number;
  displayName: string;
  tone?: 'dark' | 'light';
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function RemoteAudio({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    el.play().catch(() => {
      // Browser may block autoplay until user interaction
    });
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

export function VoiceRoomBar({
  room,
  label,
  userId,
  displayName,
  tone = 'dark',
}: VoiceRoomBarProps) {
  const [joined, setJoined] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [participants, setParticipants] = useState<VoiceParticipant[]>([]);
  const [showList, setShowList] = useState(false);
  const [remoteStreams, setRemoteStreams] = useState<Record<number, MediaStream>>({});

  const wsRef = useRef<WebSocket | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map());
  const mutedRef = useRef(false);

  mutedRef.current = muted;

  const cleanupPeer = (peerId: number) => {
    const pc = peersRef.current.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      peersRef.current.delete(peerId);
    }
    pendingIceRef.current.delete(peerId);
    setRemoteStreams((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  };

  const leaveVoice = () => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'voice_leave', room, userId }));
      } catch {
        // ignore
      }
      ws.close();
    }
    wsRef.current = null;

    for (const peerId of Array.from(peersRef.current.keys())) {
      cleanupPeer(peerId);
    }

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }

    setRemoteStreams({});
    setParticipants([]);
    setJoined(false);
    setConnecting(false);
    setMuted(false);
  };

  // Passive read-only watcher so users can inspect who joined the mic room BEFORE joining
  useEffect(() => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let watchWs: WebSocket | null = null;
    try {
      watchWs = new WebSocket(`${proto}//${window.location.host}/ws`);
      watchWs.onopen = () => {
        watchWs?.send(JSON.stringify({ type: 'voice_watch', room }));
      };
      watchWs.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            room?: string;
            payload?: { participants?: VoiceParticipant[] };
          };
          if (msg.room === room && msg.type === 'voice_participants') {
            setParticipants(msg.payload?.participants ?? []);
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
    return () => {
      try {
        watchWs?.close();
      } catch {
        // ignore
      }
      leaveVoice();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, userId]);

  const sendSignal = (targetUserId: number, signal: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'voice_signal',
          room,
          fromUserId: userId,
          targetUserId,
          signal,
        }),
      );
    }
  };

  const createPeerConnection = (peerId: number): RTCPeerConnection => {
    cleanupPeer(peerId);
    const pc = new RTCPeerConnection(RTC_CONFIG);

    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendSignal(peerId, { type: 'ice', candidate: ev.candidate.toJSON() });
      }
    };

    pc.ontrack = (ev) => {
      const [remoteStream] = ev.streams;
      if (remoteStream) {
        setRemoteStreams((prev) => ({ ...prev, [peerId]: remoteStream }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        cleanupPeer(peerId);
      }
    };

    peersRef.current.set(peerId, pc);
    return pc;
  };

  const joinVoice = async () => {
    setVoiceError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setVoiceError('Microphone voice chat is not supported in this browser.');
      return;
    }

    setConnecting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      localStreamRef.current = stream;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'voice_join',
            room,
            userId,
            displayName,
            muted: false,
          }),
        );
        setJoined(true);
        setConnecting(false);
        setMuted(false);
      };

      ws.onmessage = async (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            room?: string;
            payload?: Record<string, unknown>;
          };
          if (msg.room !== room) return;

          if (msg.type === 'voice_participants') {
            const list = (msg.payload?.participants as VoiceParticipant[]) ?? [];
            setParticipants(list);
          } else if (msg.type === 'voice_peer_joined') {
            const peerId = msg.payload?.userId as number | undefined;
            if (!peerId || peerId === userId) return;
            const pc = createPeerConnection(peerId);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            sendSignal(peerId, { type: 'sdp', description: pc.localDescription });
          } else if (msg.type === 'voice_peer_left') {
            const peerId = msg.payload?.userId as number | undefined;
            if (peerId) cleanupPeer(peerId);
          } else if (msg.type === 'voice_signal') {
            const fromUserId = msg.payload?.fromUserId as number | undefined;
            const signal = msg.payload?.signal as
              | { type: 'sdp'; description: RTCSessionDescriptionInit }
              | { type: 'ice'; candidate: RTCIceCandidateInit }
              | undefined;
            if (!fromUserId || !signal || fromUserId === userId) return;

            if (signal.type === 'sdp') {
              let pc = peersRef.current.get(fromUserId);
              if (signal.description.type === 'offer') {
                pc = createPeerConnection(fromUserId);
                await pc.setRemoteDescription(new RTCSessionDescription(signal.description));
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                sendSignal(fromUserId, { type: 'sdp', description: pc.localDescription });
              } else if (pc) {
                await pc.setRemoteDescription(new RTCSessionDescription(signal.description));
              }

              const queued = pendingIceRef.current.get(fromUserId) ?? [];
              pendingIceRef.current.delete(fromUserId);
              if (pc) {
                for (const cand of queued) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                }
              }
            } else if (signal.type === 'ice') {
              const pc = peersRef.current.get(fromUserId);
              if (pc && pc.remoteDescription) {
                await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
              } else {
                const list = pendingIceRef.current.get(fromUserId) ?? [];
                list.push(signal.candidate);
                pendingIceRef.current.set(fromUserId, list);
              }
            }
          }
        } catch {
          // Ignore malformed signaling messages
        }
      };

      ws.onerror = () => {
        setVoiceError('Voice connection error. Please try joining again.');
        leaveVoice();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          setJoined(false);
          setConnecting(false);
        }
      };
    } catch (err) {
      const denied = err instanceof DOMException && err.name === 'NotAllowedError';
      setVoiceError(
        denied
          ? 'Microphone permission denied. Allow mic access in your browser to talk.'
          : 'Could not access microphone. Check your audio device settings.',
      );
      setConnecting(false);
      leaveVoice();
    }
  };

  const toggleMute = () => {
    const nextMuted = !mutedRef.current;
    setMuted(nextMuted);
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getAudioTracks()) {
        track.enabled = !nextMuted;
      }
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'voice_mute', room, userId, muted: nextMuted }));
    }
  };

  const isDark = tone === 'dark';

  return (
    <div
      className={`rounded-xl px-4 py-3 border flex flex-col gap-2 ${
        isDark
          ? 'bg-white/5 border-white/10 text-white'
          : 'bg-[#142038] border-cyan-500/20 text-slate-100'
      }`}
    >
      {/* Hidden audio playback elements for remote peers */}
      {Object.entries(remoteStreams).map(([peerId, stream]) => (
        <RemoteAudio key={peerId} stream={stream} />
      ))}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Radio className={`w-4 h-4 shrink-0 ${joined ? 'text-emerald-400' : isDark ? 'text-slate-400' : 'text-slate-400'}`} />
          <div className="min-w-0">
            <p className={`text-xs font-semibold ${isDark ? 'text-white' : 'text-slate-100'}`}>
              {label}
            </p>
            <p className={`text-[11px] truncate ${isDark ? 'text-slate-300' : 'text-slate-400'}`}>
              {participants.length > 0
                ? `${participants.length} joined · ${joined ? 'Live mic active' : 'Click Join Voice or View Speakers'}`
                : joined
                  ? 'Connected · waiting for others'
                  : 'Live microphone voice channel (0 joined)'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowList((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F192D] border border-cyan-500/30 hover:border-cyan-400/60 text-cyan-200 text-xs font-semibold whitespace-nowrap"
          >
            <Users className="w-3.5 h-3.5" />
            <span>View Speakers ({participants.length})</span>
            {showList ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {!joined ? (
            <button
              type="button"
              disabled={connecting}
              onClick={joinVoice}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Mic className="w-3.5 h-3.5" />
              {connecting ? 'Connecting...' : 'Join Voice'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleMute}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap border ${
                  muted
                    ? isDark
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-amber-500/12 border-amber-500/45 text-amber-300'
                    : isDark
                      ? 'bg-white/10 border-white/20 text-white hover:bg-white/15'
                      : 'bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-700'
                }`}
              >
                {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {muted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={leaveVoice}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap border ${
                  isDark
                    ? 'bg-red-500/20 border-red-400/40 text-red-200 hover:bg-red-500/30'
                    : 'bg-red-500/12 border-red-500/35 text-red-400 hover:bg-red-500/25'
                }`}
              >
                <PhoneOff className="w-3.5 h-3.5" />
                Leave
              </button>
            </>
          )}
        </div>
      </div>

      {/* Expandable full list of players currently joined on mic */}
      {showList && (
        <div className="mt-1 pt-3 border-t border-cyan-500/20">
          {participants.length === 0 ? (
            <p className="text-xs text-slate-400">No players have joined the mic yet. Click Join Voice to start talking.</p>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {participants.map((p) => (
                <div
                  key={p.userId}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0F192D] border border-cyan-500/20"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                        p.muted
                          ? 'bg-slate-700 text-slate-300'
                          : 'bg-emerald-500/25 text-emerald-200 ring-2 ring-emerald-400/50'
                      }`}
                    >
                      {p.displayName.trim().slice(0, 1).toUpperCase() || '?'}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">
                        {p.displayName} {p.userId === userId ? '(You)' : ''}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {p.muted ? 'Mic muted' : 'Live on mic'}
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
        <p className={`text-[11px] ${isDark ? 'text-red-300' : 'text-red-400'}`}>{voiceError}</p>
      )}
    </div>
  );
}
