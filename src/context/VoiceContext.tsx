import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from './AuthContext.tsx';

export interface VoiceParticipant {
  userId: number;
  displayName: string;
  muted: boolean;
}

export interface VoiceRoomInfo {
  room: string;
  label: string;
  tournamentId: number;
  returnPath: string;
  displayName?: string;
}

export type VoiceLeavePrompt =
  | { type: 'leave' }
  | { type: 'switch'; target: VoiceRoomInfo }
  | { type: 'navigate'; targetPath: string; doNavigate: () => void };

export interface VoiceNotice {
  message: string;
  room: VoiceRoomInfo;
  kind: 'disconnected' | 'left';
}

interface VoiceContextValue {
  availableRoom: VoiceRoomInfo | null;
  activeRoom: VoiceRoomInfo | null;
  joined: boolean;
  connecting: boolean;
  muted: boolean;
  participants: VoiceParticipant[];
  voiceError: string | null;
  leavePrompt: VoiceLeavePrompt | null;
  lastNotice: VoiceNotice | null;
  setAvailableRoom: (info: VoiceRoomInfo | null) => void;
  clearAvailableRoom: (room: string) => void;
  requestJoin: (info?: VoiceRoomInfo) => void;
  requestLeave: () => void;
  requestNavigate: (targetPath: string, doNavigate: () => void) => void;
  confirmLeave: () => void;
  confirmSwitch: () => void;
  confirmNavigateLeave: () => void;
  confirmNavigateKeep: () => void;
  cancelPrompt: () => void;
  toggleMute: () => void;
  reconnect: () => void;
  dismissNotice: () => void;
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
      // Browser may block autoplay until user gesture
    });
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

const VoiceContext = createContext<VoiceContextValue | null>(null);

export function VoiceProvider({ children }: { children: ReactNode }) {
  const { dbUser } = useAuth();
  const [availableRoom, setAvailableRoomState] = useState<VoiceRoomInfo | null>(null);
  const [activeRoom, setActiveRoom] = useState<VoiceRoomInfo | null>(null);
  const [joined, setJoined] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [participants, setParticipants] = useState<VoiceParticipant[]>([]);
  const [watchParticipants, setWatchParticipants] = useState<VoiceParticipant[]>([]);
  const [remoteStreams, setRemoteStreams] = useState<Record<number, MediaStream>>({});
  const [leavePrompt, setLeavePrompt] = useState<VoiceLeavePrompt | null>(null);
  const [lastNotice, setLastNotice] = useState<VoiceNotice | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map());
  const mutedRef = useRef(false);
  const joinedRef = useRef(false);
  const activeRoomRef = useRef<VoiceRoomInfo | null>(null);
  const deliberateLeaveRef = useRef(false);

  mutedRef.current = muted;
  joinedRef.current = joined;
  activeRoomRef.current = activeRoom;

  const setAvailableRoom = useCallback((info: VoiceRoomInfo | null) => {
    setAvailableRoomState((prev) => {
      if (!info && !prev) return prev;
      if (
        info &&
        prev &&
        prev.room === info.room &&
        prev.label === info.label &&
        prev.tournamentId === info.tournamentId &&
        prev.returnPath === info.returnPath &&
        prev.displayName === info.displayName
      ) {
        return prev;
      }
      return info;
    });
  }, []);

  const clearAvailableRoom = useCallback((room: string) => {
    setAvailableRoomState((prev) => (prev?.room === room ? null : prev));
  }, []);

  const cleanupPeer = useCallback((peerId: number) => {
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
  }, []);

  const teardownConnection = useCallback(
    (reason: 'manual' | 'switch' | 'unexpected' | 'signout' = 'manual') => {
      const prevRoom = activeRoomRef.current;
      const wasJoined = joinedRef.current;
      deliberateLeaveRef.current = reason !== 'unexpected';

      const ws = wsRef.current;
      if (ws) {
        ws.onclose = null;
        ws.onerror = null;
        ws.onmessage = null;
        if (ws.readyState === WebSocket.OPEN && prevRoom && dbUser) {
          try {
            ws.send(JSON.stringify({ type: 'voice_leave', room: prevRoom.room, userId: dbUser.id }));
          } catch {
            // ignore
          }
        }
        try {
          ws.close();
        } catch {
          // ignore
        }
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

      if (reason === 'manual' && wasJoined && prevRoom) {
        setActiveRoom(null);
        setLastNotice({
          message: `You left ${prevRoom.label}. Tap Reconnect anytime to rejoin.`,
          room: prevRoom,
          kind: 'left',
        });
      } else if (reason === 'unexpected' && wasJoined && prevRoom) {
        setActiveRoom(null);
        setLastNotice({
          message: `Voice connection to ${prevRoom.label} dropped. Tap Reconnect to resume talking.`,
          room: prevRoom,
          kind: 'disconnected',
        });
      } else if (reason === 'signout') {
        setActiveRoom(null);
        setLastNotice(null);
      }
    },
    [cleanupPeer, dbUser],
  );

  // Passive watcher for whichever room is currently available (shows live speaker count before joining)
  useEffect(() => {
    if (!dbUser || !availableRoom || joined) {
      setWatchParticipants([]);
      return;
    }
    const targetRoom = availableRoom.room;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let watchWs: WebSocket | null = null;
    try {
      watchWs = new WebSocket(`${proto}//${window.location.host}/ws`);
      watchWs.onopen = () => {
        watchWs?.send(JSON.stringify({ type: 'voice_watch', room: targetRoom }));
      };
      watchWs.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            room?: string;
            payload?: { participants?: VoiceParticipant[] };
          };
          if (msg.room === targetRoom && msg.type === 'voice_participants') {
            setWatchParticipants(msg.payload?.participants ?? []);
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
    };
  }, [availableRoom?.room, dbUser?.id, joined]);

  // Warn user before closing or refreshing tab while mic is connected
  useEffect(() => {
    if (!joined) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'You are currently connected to voice chat. Are you sure you want to leave?';
      return e.returnValue;
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [joined]);

  // Disconnect cleanly on sign-out
  useEffect(() => {
    if (!dbUser && (joinedRef.current || activeRoomRef.current)) {
      teardownConnection('signout');
    }
  }, [dbUser, teardownConnection]);

  // Disconnect only when entire VoiceProvider unmounts
  useEffect(() => {
    return () => {
      teardownConnection('signout');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const joinRoomInternal = useCallback(
    async (info: VoiceRoomInfo) => {
      if (!dbUser) return;
      setVoiceError(null);
      setLastNotice(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setVoiceError('Microphone voice chat is not supported in this browser.');
        return;
      }

      if (joinedRef.current || wsRef.current) {
        teardownConnection('switch');
      }

      deliberateLeaveRef.current = false;
      setConnecting(true);
      setActiveRoom(info);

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

        const sendSignal = (targetUserId: number, signal: unknown) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'voice_signal',
                room: info.room,
                fromUserId: dbUser.id,
                targetUserId,
                signal,
              }),
            );
          }
        };

        const createPeerConnection = (peerId: number): RTCPeerConnection => {
          cleanupPeer(peerId);
          const pc = new RTCPeerConnection(RTC_CONFIG);

          const activeStream = localStreamRef.current;
          if (activeStream) {
            for (const track of activeStream.getTracks()) {
              pc.addTrack(track, activeStream);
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

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'voice_join',
              room: info.room,
              userId: dbUser.id,
              displayName: info.displayName || dbUser.displayName,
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
            if (msg.room !== info.room) return;

            if (msg.type === 'voice_participants') {
              const list = (msg.payload?.participants as VoiceParticipant[]) ?? [];
              setParticipants(list);
            } else if (msg.type === 'voice_peer_joined') {
              const peerId = msg.payload?.userId as number | undefined;
              if (!peerId || peerId === dbUser.id) return;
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
              if (!fromUserId || !signal || fromUserId === dbUser.id) return;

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
          setVoiceError('Voice connection error. Tap Reconnect to try again.');
          teardownConnection('unexpected');
        };

        ws.onclose = () => {
          if (wsRef.current === ws && !deliberateLeaveRef.current) {
            teardownConnection('unexpected');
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
        setActiveRoom(null);
        teardownConnection('switch');
      }
    },
    [cleanupPeer, dbUser, teardownConnection],
  );

  const requestJoin = useCallback(
    (info?: VoiceRoomInfo) => {
      const target = info ?? availableRoom;
      if (!target || !dbUser) return;
      if (joinedRef.current && activeRoomRef.current && activeRoomRef.current.room !== target.room) {
        setLeavePrompt({ type: 'switch', target });
        return;
      }
      if (joinedRef.current && activeRoomRef.current?.room === target.room) {
        return;
      }
      void joinRoomInternal(target);
    },
    [availableRoom, dbUser, joinRoomInternal],
  );

  const requestLeave = useCallback(() => {
    if (!joinedRef.current) return;
    setLeavePrompt({ type: 'leave' });
  }, []);

  const requestNavigate = useCallback((targetPath: string, doNavigate: () => void) => {
    const active = activeRoomRef.current;
    if (!joinedRef.current || !active) {
      doNavigate();
      return;
    }
    const cleanPath = targetPath.split('?')[0];
    const stayInTournament =
      cleanPath === `/tournaments/${active.tournamentId}` ||
      cleanPath.startsWith('/matches/');
    if (stayInTournament) {
      doNavigate();
      return;
    }
    setLeavePrompt({ type: 'navigate', targetPath, doNavigate });
  }, []);

  const confirmLeave = useCallback(() => {
    setLeavePrompt(null);
    teardownConnection('manual');
  }, [teardownConnection]);

  const confirmSwitch = useCallback(() => {
    const prompt = leavePrompt;
    setLeavePrompt(null);
    if (prompt && prompt.type === 'switch') {
      void joinRoomInternal(prompt.target);
    }
  }, [joinRoomInternal, leavePrompt]);

  const confirmNavigateLeave = useCallback(() => {
    const prompt = leavePrompt;
    setLeavePrompt(null);
    teardownConnection('manual');
    if (prompt && prompt.type === 'navigate') {
      prompt.doNavigate();
    }
  }, [leavePrompt, teardownConnection]);

  const confirmNavigateKeep = useCallback(() => {
    const prompt = leavePrompt;
    setLeavePrompt(null);
    if (prompt && prompt.type === 'navigate') {
      prompt.doNavigate();
    }
  }, [leavePrompt]);

  const cancelPrompt = useCallback(() => {
    setLeavePrompt(null);
  }, []);

  const toggleMute = useCallback(() => {
    const active = activeRoomRef.current;
    if (!active || !dbUser) return;
    const nextMuted = !mutedRef.current;
    setMuted(nextMuted);
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getAudioTracks()) {
        track.enabled = !nextMuted;
      }
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'voice_mute',
          room: active.room,
          userId: dbUser.id,
          muted: nextMuted,
        }),
      );
    }
  }, [dbUser]);

  const reconnect = useCallback(() => {
    const target = lastNotice?.room ?? activeRoomRef.current ?? availableRoom;
    if (!target) return;
    void joinRoomInternal(target);
  }, [availableRoom, joinRoomInternal, lastNotice]);

  const dismissNotice = useCallback(() => {
    setLastNotice(null);
    setVoiceError(null);
  }, []);

  const displayedParticipants = joined ? participants : watchParticipants;

  return (
    <VoiceContext.Provider
      value={{
        availableRoom,
        activeRoom,
        joined,
        connecting,
        muted,
        participants: displayedParticipants,
        voiceError,
        leavePrompt,
        lastNotice,
        setAvailableRoom,
        clearAvailableRoom,
        requestJoin,
        requestLeave,
        requestNavigate,
        confirmLeave,
        confirmSwitch,
        confirmNavigateLeave,
        confirmNavigateKeep,
        cancelPrompt,
        toggleMute,
        reconnect,
        dismissNotice,
      }}
    >
      {/* Keep remote audio elements mounted across all tabs & pages */}
      {Object.entries(remoteStreams).map(([peerId, stream]) => (
        <RemoteAudio key={peerId} stream={stream} />
      ))}
      {children}
    </VoiceContext.Provider>
  );
}

export function useVoice(): VoiceContextValue {
  const ctx = useContext(VoiceContext);
  if (!ctx) {
    throw new Error('useVoice must be used inside VoiceProvider.');
  }
  return ctx;
}
