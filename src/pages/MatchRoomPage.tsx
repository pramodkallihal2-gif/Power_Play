import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Award, Crosshair, History, Lock, MessageSquare, Search, Send, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiJson } from '../lib/firebase.ts';
import { formatOvers, formatRole, formatStage } from '../lib/format.ts';
import {
  getWinnerGlimpseInfo,
  playNotifySound,
  refreshCustomAudioMeta,
  stopAllAudio,
  unlockAudio,
} from '../lib/notify-sound.ts';
import {
  isCommentaryVoiceEnabled,
  setCommentaryVoiceEnabled,
  speakBallDelivery,
  speakCommentaryResult,
} from '../lib/commentary-voice.ts';
import { useSocketRoom } from '../hooks/useSocketRoom.ts';
import { FranchiseBadge } from '../components/FranchiseBadge.tsx';
import { VoiceRoomBar } from '../components/VoiceRoomBar.tsx';
import { FieldVisualizer } from '../components/FieldVisualizer.tsx';
import type { FieldPlacement, FieldPreset } from '../lib/fielding.ts';
import type { MatchDelivery, MatchHeadToHeadEntry, MatchRow, Player, TeamWithFranchise } from '../types/app.ts';

const PITCH_IMG = '/src/assets/images/pitch_conditions_aerial_1798386218743.jpg';

interface MatchLineup {
  id: number;
  matchId: number;
  teamId: number;
  playingXiIds: number[];
  captainId: number;
  keeperId: number;
  impactPlayerId: number | null;
  impactPoolIds?: number[];
}

interface PlayerOfMatchSummary {
  player: Player;
  franchiseCode: string;
  franchiseColor: string;
  runsScored: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  wickets: number;
  ballsBowled: number;
  runsConceded: number;
}

interface PlayerStatRow {
  stat: {
    teamId: number;
    playerId: number;
    runsScored: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    isOut: boolean;
    dismissalText: string;
    ballsBowled: number;
    runsConceded: number;
    wickets: number;
    maidens: number;
    battingPosition?: number;
  };
  player: Player;
}

interface ChatMsg {
  id: number;
  body: string;
  createdAt: string;
  userId: number;
  displayName: string;
}

interface MatchDetail {
  match: MatchRow;
  homeTeam: TeamWithFranchise | null;
  awayTeam: TeamWithFranchise | null;
  lineups: MatchLineup[];
  deliveries: MatchDelivery[];
  stats: PlayerStatRow[];
  homeSquad: Player[];
  awaySquad: Player[];
  myTeamId: number | null;
  isHost?: boolean;
  homeIsAi?: boolean;
  awayIsAi?: boolean;
  canQuickSim?: boolean;
  canAccessPrivateChat?: boolean;
  tournamentName?: string;
  tournamentStatus?: string;
  impactPlayerEnabled?: boolean;
  playerOfMatch?: PlayerOfMatchSummary | null;
  headToHead?: MatchHeadToHeadEntry[];
  onlineUserIds: number[];
}

export function MatchRoomPage({
  matchId,
  onNavigate,
}: {
  matchId: number;
  onNavigate: (path: string) => void;
}) {
  const { dbUser } = useAuth();
  const [data, setData] = useState<MatchDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [subTab, setSubTab] = useState<'live' | 'scorecard' | 'commentary'>('live');
  const [selectedH2hBatterId, setSelectedH2hBatterId] = useState<number | null>(null);

  // Playing XI draft state
  const [xiIds, setXiIds] = useState<number[]>([]);
  const [captainId, setCaptainId] = useState<number>(0);
  const [keeperId, setKeeperId] = useState<number>(0);
  const [impactPlayerId, setImpactPlayerId] = useState<number | null>(null);
  const [impactPoolIds, setImpactPoolIds] = useState<number[]>([]);
  const [xiInitialized, setXiInitialized] = useState(false);

  // Openers & Live Impact Sub state
  const [openerStrikerId, setOpenerStrikerId] = useState<number | null>(null);
  const [openerNonStrikerId, setOpenerNonStrikerId] = useState<number | null>(null);
  const [impactOutId, setImpactOutId] = useState<number>(0);
  const [impactInId, setImpactInId] = useState<number>(0);

  // Playing XI builder UX controls
  const [xiSearch, setXiSearch] = useState('');
  const [xiRoleFilter, setXiRoleFilter] = useState<'all' | Player['role']>('all');
  const [xiOriginFilter, setXiOriginFilter] = useState<'all' | 'domestic' | 'overseas'>('all');
  const [showOpponentSquad, setShowOpponentSquad] = useState(false);

  // Feedback notice for skips & lineup saves
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [skippingMode, setSkippingMode] = useState<'over' | 'innings' | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => isCommentaryVoiceEnabled());
  const lastSpokenSeqRef = useRef<number | null>(null);
  const soundTimerRef = useRef<number | null>(null);
  const playedCompletionSoundForRef = useRef<number | null>(null);
  const finalGlimpseAutoShownForRef = useRef<number | null>(null);
  const finalVideoRef = useRef<HTMLVideoElement | null>(null);
  const [winnerGlimpse, setWinnerGlimpse] = useState<ReturnType<typeof getWinnerGlimpseInfo>>(null);
  const [showFinalGlimpse, setShowFinalGlimpse] = useState(false);
  const [finalVideoFailed, setFinalVideoFailed] = useState(false);
  const [finalVideoMuted, setFinalVideoMuted] = useState(false);

  // Chat sessions (Private Match Chat + League Chat)
  const [chatTab, setChatTab] = useState<'private' | 'league'>('private');
  const [privateMsgs, setPrivateMsgs] = useState<ChatMsg[]>([]);
  const [leagueMsgs, setLeagueMsgs] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [canPostLeague, setCanPostLeague] = useState(false);

  const load = useCallback(() => {
    apiJson<MatchDetail>(`/api/matches/${matchId}`)
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load match.'))
      .finally(() => setLoading(false));
  }, [matchId]);

  const loadPrivateChat = useCallback(() => {
    if (!dbUser) return;
    apiJson<{ messages: ChatMsg[] }>(`/api/matches/${matchId}/messages`)
      .then((res) => setPrivateMsgs(res.messages))
      .catch(() => {});
  }, [matchId, dbUser]);

  const loadLeagueChat = useCallback((tid: number) => {
    if (!dbUser) return;
    apiJson<{ messages: ChatMsg[]; canPost: boolean }>(`/api/tournaments/${tid}/messages`)
      .then((res) => {
        setLeagueMsgs(res.messages);
        setCanPostLeague(res.canPost);
      })
      .catch(() => {});
  }, [dbUser]);

  useEffect(() => {
    setXiInitialized(false);
    setImpactPoolIds([]);
    setOpenerStrikerId(null);
    setOpenerNonStrikerId(null);
    setImpactOutId(0);
    setImpactInId(0);
    setStatusNotice(null);
    setShowOpponentSquad(false);
    setPrivateMsgs([]);
    setLeagueMsgs([]);
    setChatError(null);
    lastSpokenSeqRef.current = null;
    playedCompletionSoundForRef.current = null;
    finalGlimpseAutoShownForRef.current = null;
    setShowFinalGlimpse(false);
    setFinalVideoFailed(false);
    setFinalVideoMuted(false);
    if (soundTimerRef.current !== null) {
      window.clearTimeout(soundTimerRef.current);
      soundTimerRef.current = null;
    }
  }, [matchId]);

  useEffect(() => {
    void refreshCustomAudioMeta().then(() => {
      setWinnerGlimpse(getWinnerGlimpseInfo());
    });
    const handleUnlock = () => unlockAudio();
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      if (soundTimerRef.current !== null) {
        window.clearTimeout(soundTimerRef.current);
        soundTimerRef.current = null;
      }
    };
  }, [matchId]);

  useEffect(() => {
    load();
  }, [load, dbUser]);

  useEffect(() => {
    if (!data || !dbUser) return;
    if (data.canAccessPrivateChat) {
      loadPrivateChat();
    } else {
      setChatTab('league');
    }
    loadLeagueChat(data.match.tournamentId);
  }, [data?.match.tournamentId, data?.canAccessPrivateChat, dbUser, loadPrivateChat, loadLeagueChat]);

  const prevStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const curStatus = data?.match.status ?? null;
    const isFinalMatch = data?.match.stage === 'final';
    if (data && curStatus === 'completed' && isFinalMatch) {
      // Final match: strictly NO victory/defeat sound — auto-play Winner Glimpse instead
      if (soundTimerRef.current !== null) {
        window.clearTimeout(soundTimerRef.current);
        soundTimerRef.current = null;
      }
      stopAllAudio();
      const seenKey = `powerplay_final_glimpse_seen_${data.match.tournamentId}_${data.match.id}`;
      let alreadyExited = false;
      try {
        alreadyExited = window.sessionStorage.getItem(seenKey) === '1';
      } catch {
        // ignore
      }
      const justFinished = prevStatusRef.current !== null && prevStatusRef.current !== 'completed';
      if ((justFinished || !alreadyExited) && finalGlimpseAutoShownForRef.current !== data.match.id) {
        finalGlimpseAutoShownForRef.current = data.match.id;
        void refreshCustomAudioMeta().then(() => {
          setWinnerGlimpse(getWinnerGlimpseInfo());
          setFinalVideoFailed(false);
          setShowFinalGlimpse(true);
        });
      }
    } else if (
      prevStatusRef.current &&
      prevStatusRef.current !== 'completed' &&
      curStatus === 'completed' &&
      data &&
      playedCompletionSoundForRef.current !== data.match.id
    ) {
      playedCompletionSoundForRef.current = data.match.id;
      const myTeamIdLocal = data.myTeamId;
      const winId = data.match.winnerTeamId;
      const soundKind =
        myTeamIdLocal && winId
          ? winId === myTeamIdLocal
            ? 'victory_anthem'
            : 'defeat_sting'
          : 'victory_anthem';
      // Ensure latest admin custom audio metadata is loaded; do not let match_update polls cancel this timer
      if (soundTimerRef.current !== null) {
        window.clearTimeout(soundTimerRef.current);
      }
      const delayMs = voiceEnabled ? 900 : 100;
      soundTimerRef.current = window.setTimeout(() => {
        soundTimerRef.current = null;
        playNotifySound(soundKind);
      }, delayMs);
    }
    prevStatusRef.current = curStatus;
  }, [data, voiceEnabled]);

  // Attempt unmuted autoplay of Final Winner Glimpse video, falling back to muted autoplay so it always starts
  useEffect(() => {
    if (!showFinalGlimpse || !winnerGlimpse?.mimeType.startsWith('video/')) return;
    const vid = finalVideoRef.current;
    if (!vid) return;
    stopAllAudio();
    vid.muted = false;
    setFinalVideoMuted(false);
    const p = vid.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        vid.muted = true;
        setFinalVideoMuted(true);
        vid.play().catch(() => {});
      });
    }
  }, [showFinalGlimpse, winnerGlimpse?.url, winnerGlimpse?.mimeType]);

  // Speak ONLY the latest live ball result loudly in a female voice (same for AI and Human-Only matches)
  useEffect(() => {
    if (!data) return;
    const latest = data.deliveries?.[0];
    if (lastSpokenSeqRef.current === null) {
      // Seed on initial load: 0 for fresh match (so ball #1 speaks!), or latest seq for in-progress/old match
      lastSpokenSeqRef.current = latest ? latest.sequenceNumber : 0;
      return;
    }
    if (!latest) return;
    if (latest.sequenceNumber > lastSpokenSeqRef.current) {
      const delta = latest.sequenceNumber - lastSpokenSeqRef.current;
      lastSpokenSeqRef.current = latest.sequenceNumber;
      const isFinalCompleted = data.match.stage === 'final' && data.match.status === 'completed';
      const shouldSpeakLiveBall =
        !isFinalCompleted && (data.match.status === 'in_progress' || (data.match.status === 'completed' && delta <= 2));
      if (voiceEnabled && shouldSpeakLiveBall) {
        speakBallDelivery(latest);
      }
    }
  }, [data, voiceEnabled]);

  const toggleVoiceCommentary = () => {
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    setCommentaryVoiceEnabled(next);
    if (next) {
      speakCommentaryResult('Voice commentary ready!');
    }
  };

  useSocketRoom(`match:${matchId}`, dbUser?.id, (msg) => {
    if (msg.type === 'match_update' || msg.type === 'presence') {
      load();
    } else if (msg.type === 'match_chat_message' && msg.payload) {
      const incoming = msg.payload as ChatMsg;
      setPrivateMsgs((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
    }
  });

  useSocketRoom(data ? `tournament:${data.match.tournamentId}` : null, dbUser?.id, (msg) => {
    if (msg.type === 'chat_message' && msg.payload) {
      const incoming = msg.payload as ChatMsg;
      setLeagueMsgs((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
    }
  });

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    const body = chatInput.trim();
    if (!body || !data) return;
    setChatError(null);
    try {
      if (chatTab === 'private') {
        const res = await apiJson<{ message: ChatMsg }>(`/api/matches/${matchId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ body }),
        });
        setPrivateMsgs((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      } else {
        const res = await apiJson<{ message: ChatMsg }>(`/api/tournaments/${data.match.tournamentId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ body }),
        });
        setLeagueMsgs((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      }
      setChatInput('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to send message.');
    }
  };

  const handleQuickSim = async () => {
    setStatusNotice(null);
    const res = await act<{ simulated?: boolean }>(`/api/matches/${matchId}/sim-ai`);
    if (res?.simulated) {
      setStatusNotice('Match simulated to completion.');
      setSubTab('scorecard');
    }
  };

  const buildSmartBestXi = (squad: Player[]) => {
    const picked: Player[] = [];
    let os = 0;
    const canAdd = (p: Player) =>
      picked.length < 11 && !picked.some((x) => x.id === p.id) && (!p.isOverseas || os < 4);
    const add = (p: Player | undefined) => {
      if (!p || !canAdd(p)) return false;
      picked.push(p);
      if (p.isOverseas) os++;
      return true;
    };

    const byOverall = [...squad].sort((a, b) => b.overallRating - a.overallRating);
    const byBat = [...squad].sort((a, b) => b.battingRating - a.battingRating);
    const byBowl = [...squad].sort((a, b) => b.bowlingRating - a.bowlingRating);

    // 1. At least one wicketkeeper
    add(byOverall.find((p) => p.role === 'wicketkeeper'));
    // 2. Core batters (up to 3 specialist batters)
    let battersAdded = 0;
    for (const p of byBat) {
      if (battersAdded >= 3) break;
      if (p.role === 'batter' && add(p)) battersAdded++;
    }
    // 3. Bowling attack (ensure at least 5 players with solid bowling)
    const bowlingCount = () =>
      picked.filter((p) => p.role === 'bowler' || p.role === 'all_rounder' || p.bowlingRating >= 60).length;
    for (const p of byBowl) {
      if (bowlingCount() >= 5) break;
      if (p.role === 'bowler' || p.role === 'all_rounder') add(p);
    }
    // 4. Fill remaining spots with highest overall rating respecting <= 4 overseas
    for (const p of byOverall) {
      if (picked.length >= 11) break;
      add(p);
    }

    // Arrange batting order logically: batters & keepers first, then all-rounders, then bowlers
    const orderRank = (p: Player) =>
      p.role === 'batter' || p.role === 'wicketkeeper' ? 0 : p.role === 'all_rounder' ? 1 : 2;
    const ordered = [...picked].sort((a, b) => {
      const rankDiff = orderRank(a) - orderRank(b);
      if (rankDiff !== 0) return rankDiff;
      return b.battingRating - a.battingRating;
    });

    const bestCap = [...ordered].sort((a, b) => b.overallRating - a.overallRating)[0]?.id ?? 0;
    const bestWk =
      ordered.filter((p) => p.role === 'wicketkeeper').sort((a, b) => b.overallRating - a.overallRating)[0]?.id ??
      ordered[0]?.id ??
      0;

    return {
      ids: ordered.map((p) => p.id),
      captain: bestCap,
      keeper: bestWk,
    };
  };

  // Pre-fill Playing XI editor from saved lineup or sensible squad default
  useEffect(() => {
    if (!data || xiInitialized || !data.myTeamId) return;
    const saved = data.lineups.find((l) => l.teamId === data.myTeamId);
    const mySquad = data.myTeamId === data.match.homeTeamId ? data.homeSquad : data.awaySquad;
    if (saved) {
      setXiIds(saved.playingXiIds);
      setCaptainId(saved.captainId);
      setKeeperId(saved.keeperId);
      setImpactPlayerId(saved.impactPlayerId);
      const pool =
        Array.isArray(saved.impactPoolIds) && saved.impactPoolIds.length > 0
          ? saved.impactPoolIds
          : saved.impactPlayerId
            ? [saved.impactPlayerId]
            : [];
      setImpactPoolIds(pool);
      setXiInitialized(true);
    } else if (mySquad.length >= 11) {
      const smart = buildSmartBestXi(mySquad);
      setXiIds(smart.ids);
      setCaptainId(smart.captain);
      setKeeperId(smart.keeper);
      const defaultPool = [...mySquad]
        .filter((p) => !smart.ids.includes(p.id))
        .sort((a, b) => b.overallRating - a.overallRating)
        .slice(0, 5)
        .map((p) => p.id);
      setImpactPoolIds(defaultPool);
      setImpactPlayerId(defaultPool[0] ?? null);
      setXiInitialized(true);
    }
  }, [data, xiInitialized]);

  const act = async <T = Record<string, unknown>,>(url: string, body?: object): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiJson<T>(url, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      load();
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleSkipAction = async (mode: 'over' | 'innings') => {
    setSkippingMode(mode);
    setStatusNotice(null);
    const res = await act<{
      approved?: boolean;
      waitingForOpponent?: boolean;
      ballsSimulated?: number;
      stoppedReason?: string;
    }>(`/api/matches/${matchId}/skip-request`, { mode });
    setSkippingMode(null);
    if (!res) return;
    if (res.waitingForOpponent) {
      setStatusNotice(`Skip ${mode === 'over' ? 'over' : 'innings'} request sent — waiting for opponent approval.`);
    } else if (res.approved) {
      const count = res.ballsSimulated ?? 0;
      const reason =
        res.stoppedReason === 'match_complete'
          ? 'match complete'
          : res.stoppedReason === 'innings_complete'
            ? 'innings complete'
            : res.stoppedReason === 'over_complete'
              ? 'over complete'
              : 'done';
      setStatusNotice(`Skipped ${count} deliver${count === 1 ? 'y' : 'ies'} — ${reason}.`);
      if (res.stoppedReason === 'innings_complete' || res.stoppedReason === 'match_complete') {
        setSubTab('scorecard');
      }
    }
  };

  const handleSkipRespond = async (approve: boolean) => {
    if (approve) setSkippingMode(data?.match.liveState?.skipRequest?.mode ?? 'innings');
    setStatusNotice(null);
    const res = await act<{
      approved?: boolean;
      ballsSimulated?: number;
      stoppedReason?: string;
    }>(`/api/matches/${matchId}/skip-respond`, { approve });
    setSkippingMode(null);
    if (!res) return;
    if (!approve) {
      setStatusNotice('Skip request declined.');
      return;
    }
    const count = res.ballsSimulated ?? 0;
    const reason =
      res.stoppedReason === 'match_complete'
        ? 'match complete'
        : res.stoppedReason === 'innings_complete'
          ? 'innings complete'
          : res.stoppedReason === 'over_complete'
            ? 'over complete'
            : 'done';
    setStatusNotice(`Skipped ${count} deliver${count === 1 ? 'y' : 'ies'} — ${reason}.`);
    if (res.stoppedReason === 'innings_complete' || res.stoppedReason === 'match_complete') {
      setSubTab('scorecard');
    }
  };

  if (loading) {
    return <div className="p-8 bg-[#142038] border border-cyan-500/20 rounded-xl text-sm text-slate-400">Loading match room...</div>;
  }
  if (!data) {
    return <div className="p-8 bg-[#142038] border border-red-500/35 rounded-xl text-sm text-red-400">{error ?? 'Match not found.'}</div>;
  }

  const {
    match,
    homeTeam,
    awayTeam,
    lineups,
    deliveries,
    stats,
    homeSquad,
    awaySquad,
    myTeamId,
    isHost = false,
    canQuickSim = false,
    canAccessPrivateChat = false,
    tournamentName = 'League',
    onlineUserIds,
  } = data;
  const allPlayersMap = new Map<number, Player>();
  for (const p of [...homeSquad, ...awaySquad]) allPlayersMap.set(p.id, p);

  const isHomeOwner = myTeamId !== null && myTeamId === match.homeTeamId;
  const isAwayOwner = myTeamId !== null && myTeamId === match.awayTeamId;
  const myTeamWrapped = isHomeOwner ? homeTeam : isAwayOwner ? awayTeam : null;
  const mySquad = isHomeOwner ? homeSquad : isAwayOwner ? awaySquad : [];
  const opponentSquad = isHomeOwner ? awaySquad : isAwayOwner ? homeSquad : [];
  const opponentTeam = isHomeOwner ? awayTeam : isAwayOwner ? homeTeam : null;
  const myXiConfirmed = isHomeOwner ? match.homeXiConfirmed : isAwayOwner ? match.awayXiConfirmed : false;

  const live = match.liveState;
  const battingTeam = live ? (live.battingTeamId === match.homeTeamId ? homeTeam : awayTeam) : null;
  const bowlingTeam = live ? (live.bowlingTeamId === match.homeTeamId ? homeTeam : awayTeam) : null;
  const tossWinner = match.tossWinnerTeamId === match.homeTeamId ? homeTeam : match.tossWinnerTeamId === match.awayTeamId ? awayTeam : null;

  const pending = live?.pendingDecision ?? null;
  const isMyPendingDecision = Boolean(pending && myTeamId === pending.teamId);
  const skipReq = live?.skipRequest ?? null;
  const isIncomingSkipReq = Boolean(skipReq && myTeamId && skipReq.requestedByTeamId !== myTeamId);

  const toggleXiPlayer = (p: Player) => {
    if (xiIds.includes(p.id)) {
      const next = xiIds.filter((id) => id !== p.id);
      setXiIds(next);
      if (captainId === p.id) setCaptainId(next[0] ?? 0);
      if (keeperId === p.id) setKeeperId(next[0] ?? 0);
    } else if (xiIds.length < 11) {
      setXiIds([...xiIds, p.id]);
      if (impactPlayerId === p.id) setImpactPlayerId(null);
      if (impactPoolIds.includes(p.id)) setImpactPoolIds(impactPoolIds.filter((id) => id !== p.id));
      if (!captainId) setCaptainId(p.id);
      if (!keeperId && p.role === 'wicketkeeper') setKeeperId(p.id);
    }
  };

  const toggleImpactContender = (pid: number) => {
    setImpactPoolIds((prev) => {
      if (prev.includes(pid)) {
        const next = prev.filter((id) => id !== pid);
        if (impactPlayerId === pid) setImpactPlayerId(next[0] ?? null);
        return next;
      }
      if (prev.length >= 5) return prev;
      const next = [...prev, pid];
      if (!impactPlayerId) setImpactPlayerId(pid);
      return next;
    });
  };

  const moveOrder = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= xiIds.length) return;
    const copy = [...xiIds];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setXiIds(copy);
  };

  const selectedPlayers = xiIds.map((id) => allPlayersMap.get(id)).filter((p): p is Player => Boolean(p));
  const selectedOverseas = selectedPlayers.filter((p) => p.isOverseas).length;
  const selectedKeepers = selectedPlayers.filter((p) => p.role === 'wicketkeeper').length;
  const selectedBowlers = selectedPlayers.filter(
    (p) => p.role === 'bowler' || p.role === 'all_rounder' || p.bowlingRating >= 60,
  ).length;
  const benchPlayers = [...mySquad]
    .filter((p) => !xiIds.includes(p.id))
    .sort((a, b) => b.overallRating - a.overallRating);

  const filteredMySquad = [...mySquad]
    .filter((p) => {
      if (xiRoleFilter !== 'all' && p.role !== xiRoleFilter) return false;
      if (xiOriginFilter === 'domestic' && p.isOverseas) return false;
      if (xiOriginFilter === 'overseas' && !p.isOverseas) return false;
      if (xiSearch.trim()) {
        const q = xiSearch.trim().toLowerCase();
        return p.name.toLowerCase().includes(q) || p.country.toLowerCase().includes(q);
      }
      return true;
    })
    .sort((a, b) => b.overallRating - a.overallRating);

  const slotLabel = (idx: number) => {
    if (idx < 2) return 'Opener';
    if (idx < 4) return 'Top Order';
    if (idx < 6) return 'Middle';
    if (idx < 8) return 'Finisher';
    return 'Bowler';
  };

  const formatDeliveryChip = (d: MatchDelivery): string => {
    if (d.isWicket) return 'W';
    if (d.extraType === 'wide') return d.totalRuns > 1 ? `${d.totalRuns}WD` : 'WD';
    if (d.extraType === 'no_ball') return d.runsBatter > 0 ? `${d.runsBatter}NB` : 'NB';
    if (d.extraType === 'bye') return `${d.extras}B`;
    if (d.extraType === 'leg_bye') return `${d.extras}LB`;
    return d.totalRuns === 0 ? '•' : String(d.totalRuns);
  };

  const ballChipClass = (tag: string, dark = true) => {
    if (tag === 'W') {
      return dark
        ? 'bg-red-600/90 border-red-400 text-white'
        : 'bg-red-500/20 border-red-500/45 text-red-300';
    }
    if (tag === '4' || tag === '6') {
      return dark
        ? 'bg-[#0D6E4F] border-emerald-400 text-white'
        : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200';
    }
    if (tag.includes('WD') || tag.includes('NB') || tag.includes('B') || tag.includes('LB')) {
      return dark
        ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
        : 'bg-amber-500/15 border-amber-400/40 text-amber-200';
    }
    return dark
      ? 'bg-white/10 border-white/15 text-slate-200'
      : 'bg-slate-800/80 border-slate-700 text-slate-300';
  };

  const currentInningsDeliveries = live ? deliveries.filter((d) => d.inningsNumber === live.inningsNumber) : [];
  const prevInningsSnapshot =
    live && live.inningsNumber > 1
      ? live.inningsHistory.find((h) => h.inningsNumber === live.inningsNumber - 1) ??
        live.inningsHistory[live.inningsHistory.length - 1] ??
        null
      : null;
  const showPrevInningsRecap = Boolean(
    live &&
      match.status === 'in_progress' &&
      live.inningsNumber > 1 &&
      live.legalBalls === 0 &&
      live.currentOverBalls.length === 0 &&
      currentInningsDeliveries.length === 0 &&
      prevInningsSnapshot,
  );
  const prevInningsDeliveries = prevInningsSnapshot
    ? [...deliveries.filter((d) => d.inningsNumber === prevInningsSnapshot.inningsNumber)].sort(
        (a, b) => a.sequenceNumber - b.sequenceNumber,
      )
    : [];
  const prevBattingTeam = prevInningsSnapshot
    ? prevInningsSnapshot.battingTeamId === homeTeam?.team.id
      ? homeTeam
      : awayTeam
    : null;
  const prevBowlingTeam = prevInningsSnapshot
    ? prevInningsSnapshot.bowlingTeamId === homeTeam?.team.id
      ? homeTeam
      : awayTeam
    : null;
  const prevOversGrouped = (() => {
    const groups = new Map<number, MatchDelivery[]>();
    for (const d of prevInningsDeliveries) {
      const list = groups.get(d.overNumber) ?? [];
      list.push(d);
      groups.set(d.overNumber, list);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  })();
  const prevLastSixTags = prevInningsDeliveries.slice(-6).map(formatDeliveryChip);
  const headToHeadEntries = data.headToHead ?? [];
  const activeH2h =
    headToHeadEntries.find((h) => h.batterId === selectedH2hBatterId) ??
    headToHeadEntries.find((h) => h.isStriker) ??
    headToHeadEntries[0] ??
    null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={() => onNavigate(`/tournaments/${match.tournamentId}`)}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-white"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Tournament Hub
        </button>
        <div className="text-xs text-slate-400">
          Match {match.matchNumber} · {formatStage(match.stage)} · {match.venue} · Pitch: {match.pitchType} · Weather: {match.weather}
        </div>
      </div>

      {error && <div className="p-3.5 rounded-lg bg-red-500/12 border border-red-500/35 text-sm text-red-400">{error}</div>}
      {statusNotice && (
        <div className="p-3 rounded-lg bg-emerald-500/12 border border-emerald-500/35 text-sm text-emerald-200 flex items-center justify-between gap-3">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-emerald-400 hover:text-emerald-950 p-0.5"
            aria-label="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Match Header / Live Broadcast Scoreboard */}
      <section className="relative rounded-xl overflow-hidden bg-[#111C33] text-white">
        <img
          src={PITCH_IMG}
          alt="Aerial cricket stadium oval and pitch"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-25"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#111C33] via-[#111C33]/90 to-[#111C33]/80" />

        <div className="relative z-10 p-6 sm:p-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              {homeTeam && (
                <FranchiseBadge code={homeTeam.franchise.code} primaryColor={homeTeam.franchise.primaryColor} textColor={homeTeam.franchise.textColor} size="lg" />
              )}
              <div>
                <p className="text-xs text-slate-300">{homeTeam?.franchise.name ?? 'TBD'}</p>
                <p className="text-2xl font-mono font-bold tabular-nums">{match.homeScoreText ?? '—'}</p>
              </div>
            </div>

            <div className="text-center">
              {live && match.status === 'in_progress' ? (
                showPrevInningsRecap && prevInningsSnapshot ? (
                  <>
                    <p className="text-xs text-amber-300 font-semibold">
                      {prevInningsSnapshot.inningsNumber >= 3 ? 'Super Over' : `Innings ${prevInningsSnapshot.inningsNumber}`} Complete · {prevBattingTeam?.franchise.code}
                    </p>
                    <p className="text-4xl sm:text-5xl font-mono font-bold tabular-nums tracking-tight mt-1">
                      {prevInningsSnapshot.runs}/{prevInningsSnapshot.wickets}
                    </p>
                    <p className="text-xs sm:text-sm font-mono tabular-nums text-slate-300 mt-1">
                      Overs {formatOvers(prevInningsSnapshot.legalBalls)} / {prevInningsSnapshot.inningsNumber >= 3 ? 1 : match.oversLimit}
                      {live.target !== null && ` · Target ${live.target}`} · Next innings awaiting 1st ball
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-emerald-300 font-medium">
                      {live.inningsNumber >= 3 ? 'Super Over' : `Innings ${live.inningsNumber}`} · {battingTeam?.franchise.code} batting
                    </p>
                    <p className="text-4xl sm:text-5xl font-mono font-bold tabular-nums tracking-tight mt-1">
                      {live.runs}/{live.wickets}
                    </p>
                    <p className="text-sm font-mono tabular-nums text-slate-300 mt-1">
                      Overs {formatOvers(live.legalBalls)} / {live.inningsNumber >= 3 ? 1 : match.oversLimit}
                      {live.target !== null && ` · Need ${Math.max(0, live.target - live.runs)} off ${Math.max(0, (live.inningsNumber >= 3 ? 1 : match.oversLimit) * 6 - live.legalBalls)}`}
                    </p>
                  </>
                )
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <p className="text-sm font-semibold text-amber-300">
                    {match.status === 'completed' ? match.resultSummary : formatStage(match.status === 'toss' ? 'Toss' : 'Pre-Match Lobby')}
                  </p>
                  {match.status === 'completed' && (
                    match.stage === 'final' ? (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            stopAllAudio();
                            setFinalVideoFailed(false);
                            setShowFinalGlimpse(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-[11px] font-bold text-slate-950 transition-colors"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          Watch Winner Glimpse
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/tournaments/${match.tournamentId}?tab=stats`)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-cyan-500/20 border border-cyan-400/45 hover:bg-cyan-500/30 text-[11px] font-semibold text-cyan-200 transition-colors"
                        >
                          Stats &amp; Player of Tournament
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/tournaments/${match.tournamentId}?tab=standings`)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 border border-white/20 hover:bg-white/20 text-[11px] font-semibold text-slate-100 transition-colors"
                        >
                          Points Table
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const won = myTeamId && match.winnerTeamId === myTeamId;
                          playNotifySound(won || !myTeamId ? 'victory_anthem' : 'defeat_sting');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/20 border border-cyan-400/45 hover:bg-cyan-500/30 text-[11px] font-bold text-cyan-200 transition-colors"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        {myTeamId && match.winnerTeamId === myTeamId
                          ? 'Play Victory Sound'
                          : myTeamId && match.winnerTeamId && match.winnerTeamId !== myTeamId
                            ? 'Play Losing Sound'
                            : 'Play Match Sound'}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right">
                <p className="text-xs text-slate-300">{awayTeam?.franchise.name ?? 'TBD'}</p>
                <p className="text-2xl font-mono font-bold tabular-nums">{match.awayScoreText ?? '—'}</p>
              </div>
              {awayTeam && (
                <FranchiseBadge code={awayTeam.franchise.code} primaryColor={awayTeam.franchise.primaryColor} textColor={awayTeam.franchise.textColor} size="lg" />
              )}
            </div>
          </div>

          {live && (
            <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-slate-200 max-w-2xl">
                {live.freeHit && <span className="font-bold text-amber-300 mr-2">FREE HIT</span>}
                {live.lastEventText}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleVoiceCommentary}
                  title={voiceEnabled ? 'Mute female ball-by-ball voice result' : 'Enable loud female ball-by-ball voice result'}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    voiceEnabled
                      ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200 hover:bg-cyan-500/30'
                      : 'bg-white/5 border-white/15 text-slate-400 hover:text-white'
                  }`}
                >
                  {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  <span>{voiceEnabled ? 'Voice Result ON' : 'Voice OFF'}</span>
                </button>
                <div className="flex items-center gap-1.5 font-mono text-xs flex-wrap">
                  {showPrevInningsRecap && prevLastSixTags.length > 0 && (
                    <span className="text-[10px] uppercase tracking-wider text-amber-300/90 font-semibold mr-1">
                      Prev Inn
                    </span>
                  )}
                  {(showPrevInningsRecap ? prevLastSixTags : live.currentOverBalls.slice(-6)).map((tag, i) => (
                    <span
                      key={i}
                      className={`min-w-8 h-8 px-1.5 rounded-md flex items-center justify-center font-bold border ${ballChipClass(tag, true)}`}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
          {dbUser && (myTeamId !== null || isHost) && (
            <div className="pt-4 border-t border-white/10">
              <VoiceRoomBar
                room={`voice:match:${matchId}`}
                label="Match Voice Room — Active Participants"
                userId={dbUser.id}
                displayName={myTeamWrapped ? `${dbUser.displayName} (${myTeamWrapped.franchise.code})` : `${dbUser.displayName} (Host)`}
                tournamentId={match.tournamentId}
                returnPath={`/matches/${matchId}`}
                tone="dark"
              />
            </div>
          )}
        </div>
      </section>

      {/* PRE-MATCH LOBBY & PLAYING XI SELECTION */}
      {(match.status === 'scheduled' || match.status === 'lobby') && (
        <div className="space-y-6">
          {canQuickSim && (
            <div className="bg-[#0F192D]/85 border border-cyan-500/20 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-400">
                {data.homeIsAi && data.awayIsAi
                  ? 'Host control: both franchises are managed by AI. You can simulate this entire match instantly.'
                  : 'Playing against an AI franchise — you can simulate this match instantly or play ball-by-ball.'}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={handleQuickSim}
                className="px-4 py-2 bg-slate-700/90 hover:bg-slate-600 text-white text-xs font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
              >
                {busy ? 'Simulating...' : 'Quick Sim AI'}
              </button>
            </div>
          )}
          {/* Ready Lobby Status */}
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-6 grid md:grid-cols-2 gap-6">
            {[
              { label: 'Home Franchise', tw: homeTeam, xi: match.homeXiConfirmed, ready: match.homeReady, isMine: isHomeOwner },
              { label: 'Away Franchise', tw: awayTeam, xi: match.awayXiConfirmed, ready: match.awayReady, isMine: isAwayOwner },
            ].map(({ label, tw, xi, ready, isMine }, idx) => {
              const ownerOnline = tw?.team.ownerUserId ? onlineUserIds.includes(tw.team.ownerUserId) : false;
              const isAiControlled = Boolean(tw?.team.isAi || tw?.team.aiTakeoverActive);
              const canToggleReady = match.status === 'scheduled' || match.status === 'lobby';
              return (
                <div key={idx} className="p-4 rounded-lg border border-cyan-500/20 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    {tw && <FranchiseBadge code={tw.franchise.code} primaryColor={tw.franchise.primaryColor} textColor={tw.franchise.textColor} />}
                    <div>
                      <p className="text-[11px] text-slate-400">{label}</p>
                      <p className="text-sm font-bold text-slate-100">{tw?.franchise.name ?? 'TBD'}</p>
                      <p className="text-xs text-slate-400">
                        {isAiControlled
                          ? tw?.team.aiTakeoverActive
                            ? 'AI Takeover (Auto-Ready)'
                            : 'AI Franchise (Auto-Ready)'
                          : `${ownerOnline ? 'Online' : 'Offline'} · XI ${xi ? 'Confirmed' : 'Pending'} · ${ready ? 'READY' : 'Not Ready'}`}
                      </p>
                      {isMine && !isAiControlled && !xi && !ready && (
                        <p className="text-[11px] text-amber-400 font-medium mt-0.5">
                          Confirm your Playing XI below before pressing Ready.
                        </p>
                      )}
                    </div>
                  </div>
                  {isMine && !isAiControlled && canToggleReady && (
                    <button
                      disabled={busy || (!xi && !ready)}
                      onClick={() => act(`/api/matches/${matchId}/ready`, { ready: !ready })}
                      title={!xi && !ready ? 'Confirm Playing XI first' : undefined}
                      className={`px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap disabled:opacity-40 ${
                        ready
                          ? 'bg-slate-700 text-slate-200 hover:bg-slate-600'
                          : 'bg-[#0D6E4F] text-white hover:bg-[#09573E]'
                      }`}
                    >
                      {ready ? 'Cancel Ready' : 'READY'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Playing XI Builder for Human Owner */}
          {myTeamId && (
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-100">Select Playing XI & Batting Order</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400 tabular-nums">
                    <span>
                      XI:{' '}
                      <strong className={xiIds.length === 11 ? 'text-emerald-400' : 'text-slate-100'}>
                        {xiIds.length}/11
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Overseas:{' '}
                      <strong className={selectedOverseas <= 4 ? 'text-emerald-400' : 'text-red-400'}>
                        {selectedOverseas}/4
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Keepers:{' '}
                      <strong className={selectedKeepers >= 1 ? 'text-emerald-400' : 'text-amber-400'}>
                        {selectedKeepers}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Bowling options:{' '}
                      <strong className={selectedBowlers >= 5 ? 'text-emerald-400' : 'text-amber-400'}>
                        {selectedBowlers}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      C:{' '}
                      <strong className="text-slate-100">
                        {captainId ? allPlayersMap.get(captainId)?.name ?? 'Set' : 'Unset'}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      WK:{' '}
                      <strong className="text-slate-100">
                        {keeperId ? allPlayersMap.get(keeperId)?.name ?? 'Set' : 'Unset'}
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={mySquad.length < 11}
                    onClick={() => {
                      const smart = buildSmartBestXi(mySquad);
                      setXiIds(smart.ids);
                      setCaptainId(smart.captain);
                      setKeeperId(smart.keeper);
                      const cleanedPool = impactPoolIds.filter((id) => !smart.ids.includes(id));
                      const nextPool =
                        cleanedPool.length > 0
                          ? cleanedPool
                          : [...mySquad]
                              .filter((p) => !smart.ids.includes(p.id))
                              .sort((a, b) => b.overallRating - a.overallRating)
                              .slice(0, 5)
                              .map((p) => p.id);
                      setImpactPoolIds(nextPool);
                      setImpactPlayerId(nextPool[0] ?? null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-700 hover:bg-slate-800/80 text-slate-200 text-xs font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                    Auto-Select Best XI
                  </button>
                  <button
                    type="button"
                    disabled={xiIds.length === 0}
                    onClick={() => {
                      setXiIds([]);
                      setCaptainId(0);
                      setKeeperId(0);
                    }}
                    className="px-3 py-2 border border-slate-700 hover:bg-slate-800/80 text-slate-300 text-xs font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowOpponentSquad((v) => !v)}
                    className={`px-3 py-2 border text-xs font-semibold rounded-lg whitespace-nowrap ${
                      showOpponentSquad
                        ? 'border-emerald-500/60 bg-slate-700/90 text-white'
                        : 'border-slate-700 hover:bg-slate-800/80 text-slate-300'
                    }`}
                  >
                    {showOpponentSquad ? 'My Squad' : 'Opponent Squad'}
                  </button>
                  <button
                    disabled={busy || xiIds.length !== 11 || selectedOverseas > 4 || !captainId || !keeperId}
                    onClick={async () => {
                      const res = await act(`/api/matches/${matchId}/lineup`, {
                        playingXiIds: xiIds,
                        captainId,
                        keeperId,
                        impactPlayerId: impactPoolIds[0] ?? impactPlayerId ?? null,
                        impactPoolIds,
                      });
                      if (res) setStatusNotice('Playing XI and Impact Player contenders saved. Click READY when set.');
                    }}
                    className="px-5 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
                  >
                    {myXiConfirmed ? 'Update Playing XI' : 'Confirm Playing XI'}
                  </button>
                </div>
              </div>

              {selectedOverseas > 4 && (
                <div className="p-3 rounded-lg bg-red-500/12 border border-red-500/35 text-xs text-red-400">
                  A maximum of 4 overseas players are allowed in the Playing XI. Remove {selectedOverseas - 4} overseas player{selectedOverseas - 4 === 1 ? '' : 's'} to confirm.
                </div>
              )}

              <div className="grid lg:grid-cols-12 gap-6">
                {/* Batting Order List */}
                <div className="lg:col-span-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-300">
                      Batting Order ({xiIds.length}/11)
                    </h3>
                    <span className="text-[11px] text-slate-400">
                      Use arrows to reorder · C = Captain · WK = Keeper
                    </span>
                  </div>

                  {xiIds.length === 0 ? (
                    <div className="border border-dashed border-slate-700 rounded-lg p-8 text-center text-xs text-slate-400">
                      No players selected yet. Pick players from your squad or use Auto-Select Best XI.
                    </div>
                  ) : (
                    <div className="divide-y divide-cyan-500/15 border border-cyan-500/20 rounded-lg">
                      {xiIds.map((pid, idx) => {
                        const p = allPlayersMap.get(pid);
                        if (!p) return null;
                        return (
                          <div key={pid} className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-800/50">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="font-mono text-slate-400 w-5 text-right tabular-nums shrink-0">
                                {idx + 1}.
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-slate-100 truncate">{p.name}</span>
                                  {p.isOverseas && (
                                    <span className="text-[10px] font-semibold text-amber-400 shrink-0">OS</span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                                  <span>{slotLabel(idx)}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatRole(p.role)}</span>
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <span className="hidden sm:inline font-mono text-[11px] text-slate-400 tabular-nums mr-1.5">
                                B{p.battingRating}/W{p.bowlingRating}
                              </span>
                              <button
                                type="button"
                                title="Set as Captain"
                                onClick={() => setCaptainId(pid)}
                                className={`px-1.5 py-0.5 rounded font-semibold ${
                                  captainId === pid ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
                                }`}
                              >
                                C
                              </button>
                              <button
                                type="button"
                                title="Set as Wicketkeeper"
                                onClick={() => setKeeperId(pid)}
                                className={`px-1.5 py-0.5 rounded font-semibold ${
                                  keeperId === pid ? 'bg-[#0D6E4F] text-white' : 'text-slate-400 hover:bg-slate-600'
                                }`}
                              >
                                WK
                              </button>
                              <button
                                type="button"
                                title="Move up"
                                disabled={idx === 0}
                                onClick={() => moveOrder(idx, -1)}
                                className="p-1 text-slate-400 hover:text-white disabled:opacity-30"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Move down"
                                disabled={idx === xiIds.length - 1}
                                onClick={() => moveOrder(idx, 1)}
                                className="p-1 text-slate-400 hover:text-white disabled:opacity-30"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Remove from XI"
                                onClick={() => toggleXiPlayer(p)}
                                className="p-1 text-slate-400 hover:text-red-600"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Impact Player Contenders Selection (up to 5 bench players) */}
                  <div className="pt-3 space-y-2 border-t border-cyan-500/20">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        Impact Player Contenders ({impactPoolIds.length}/5)
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Pick up to 5 bench substitutes for live match swap
                      </span>
                    </div>
                    {benchPlayers.length === 0 ? (
                      <p className="text-[11px] text-slate-400">Add players to your XI to nominate bench contenders.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {benchPlayers.map((bp) => {
                          const picked = impactPoolIds.includes(bp.id);
                          const maxed = !picked && impactPoolIds.length >= 5;
                          return (
                            <button
                              key={bp.id}
                              type="button"
                              disabled={maxed}
                              onClick={() => toggleImpactContender(bp.id)}
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-40 ${
                                picked
                                  ? 'bg-[#0D6E4F]/10 border-[#0D6E4F] text-emerald-400 font-semibold'
                                  : 'bg-[#142038] border-cyan-500/20 text-slate-300 hover:bg-slate-800/80'
                              }`}
                            >
                              {bp.name} · <span className="font-mono">{bp.overallRating}</span>
                              {bp.isOverseas ? ' · OS' : ''}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Squad Pool / Opponent Squad Preview */}
                <div className="lg:col-span-6 space-y-3">
                  {showOpponentSquad ? (
                    <>
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-slate-300">
                          Opponent Squad: {opponentTeam?.franchise.name ?? 'Opponent'} ({opponentSquad.length})
                        </h3>
                        <button
                          type="button"
                          onClick={() => setShowOpponentSquad(false)}
                          className="text-xs font-medium text-emerald-400 hover:underline"
                        >
                          Back to My Squad
                        </button>
                      </div>
                      <div className="max-h-[460px] overflow-y-auto divide-y divide-cyan-500/15 border border-cyan-500/20 rounded-lg">
                        {[...opponentSquad]
                          .sort((a, b) => b.overallRating - a.overallRating)
                          .map((p) => (
                            <div key={p.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <span className="font-medium text-slate-100">{p.name}</span>
                                <span className="text-slate-400 ml-2">
                                  {formatRole(p.role)} · {p.isOverseas ? `OS (${p.country})` : 'IND'}
                                </span>
                              </div>
                              <span className="font-mono text-slate-400 tabular-nums shrink-0">
                                B{p.battingRating} · W{p.bowlingRating} · <strong className="text-slate-100">{p.overallRating}</strong>
                              </span>
                            </div>
                          ))}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-300">
                          Squad Pool ({filteredMySquad.length}/{mySquad.length})
                        </h3>
                        <div className="flex items-center gap-1 text-[11px]">
                          {(['all', 'domestic', 'overseas'] as const).map((origin) => (
                            <button
                              key={origin}
                              type="button"
                              onClick={() => setXiOriginFilter(origin)}
                              className={`px-2 py-1 rounded-md font-medium capitalize ${
                                xiOriginFilter === origin
                                  ? 'bg-slate-700/90 text-white'
                                  : 'bg-slate-800/80 text-slate-400 hover:bg-slate-700'
                              }`}
                            >
                              {origin}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2">
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={xiSearch}
                            onChange={(e) => setXiSearch(e.target.value)}
                            placeholder="Search player or country..."
                            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
                          />
                        </div>
                        <select
                          value={xiRoleFilter}
                          onChange={(e) => setXiRoleFilter(e.target.value as 'all' | Player['role'])}
                          className="text-xs border border-slate-700 rounded-lg px-2.5 py-1.5 bg-[#142038] text-slate-200"
                        >
                          <option value="all">All Roles</option>
                          <option value="batter">Batters</option>
                          <option value="all_rounder">All-rounders</option>
                          <option value="wicketkeeper">Wicketkeepers</option>
                          <option value="bowler">Bowlers</option>
                        </select>
                      </div>

                      <div className="max-h-[420px] overflow-y-auto divide-y divide-cyan-500/15 border border-cyan-500/20 rounded-lg">
                        {filteredMySquad.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-400">
                            No squad players match your current filter.
                          </div>
                        ) : (
                          filteredMySquad.map((p) => {
                            const selected = xiIds.includes(p.id);
                            const blockedByXiSize = !selected && xiIds.length >= 11;
                            const blockedByOs = !selected && p.isOverseas && selectedOverseas >= 4;
                            const disabled = blockedByXiSize || blockedByOs;
                            return (
                              <div
                                key={p.id}
                                onClick={() => {
                                  if (!disabled) toggleXiPlayer(p);
                                }}
                                className={`px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                                  selected
                                    ? 'bg-[#0D6E4F]/6 cursor-pointer'
                                    : disabled
                                      ? 'opacity-50 cursor-not-allowed'
                                      : 'hover:bg-slate-800/80 cursor-pointer'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-semibold text-slate-100 truncate">{p.name}</span>
                                    {p.isOverseas && (
                                      <span className="text-[10px] font-semibold text-amber-400">OS</span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-400">
                                    {formatRole(p.role)} · {p.country}
                                    {blockedByOs && ' · OS limit (4)'}
                                  </p>
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                    B{p.battingRating} · W{p.bowlingRating} · <strong className="text-slate-100">{p.overallRating}</strong>
                                  </span>
                                  <span
                                    className={`text-[11px] font-semibold w-10 text-right ${
                                      selected ? 'text-emerald-400' : 'text-slate-400'
                                    }`}
                                  >
                                    {selected ? 'In XI' : '+ Add'}
                                  </span>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TOSS DECISION */}
      {match.status === 'toss' && (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-8 text-center space-y-4">
          <h2 className="text-2xl font-bold text-slate-100">
            {tossWinner?.franchise.name} won the toss!
          </h2>
          {myTeamId === match.tossWinnerTeamId ? (
            <>
              <p className="text-sm text-slate-400">Choose whether to bat or bowl first on this {match.pitchType} pitch.</p>
              <div className="flex items-center justify-center gap-4">
                <button
                  disabled={busy}
                  onClick={() => act(`/api/matches/${matchId}/toss-decision`, { decision: 'bat' })}
                  className="px-6 py-2.5 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg"
                >
                  Bat First
                </button>
                <button
                  disabled={busy}
                  onClick={() => act(`/api/matches/${matchId}/toss-decision`, { decision: 'bowl' })}
                  className="px-6 py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white text-sm font-semibold rounded-lg"
                >
                  Bowl First
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-400">Waiting for {tossWinner?.franchise.shortName} to choose bat or bowl.</p>
          )}
        </div>
      )}

      {/* LIVE MATCH & SCORECARDS */}
      {(match.status === 'in_progress' || match.status === 'completed') && (
        <div className="space-y-5">
          {/* Post-Match Player of the Match Banner */}
          {match.status === 'completed' && data.playerOfMatch && (
            <div className="bg-[#111C33] text-white rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 border border-amber-400/40">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-lg bg-amber-400/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                  <Award className="w-6 h-6 text-amber-300" />
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">Player of the Match</p>
                  <p className="text-lg font-bold leading-tight mt-0.5">{data.playerOfMatch.player.name}</p>
                  <p className="text-xs text-slate-300 font-mono tabular-nums mt-0.5">
                    {data.playerOfMatch.franchiseCode}
                    {data.playerOfMatch.ballsFaced > 0 || data.playerOfMatch.runsScored > 0
                      ? ` · ${data.playerOfMatch.runsScored} (${data.playerOfMatch.ballsFaced}) [${data.playerOfMatch.fours}×4, ${data.playerOfMatch.sixes}×6]`
                      : ''}
                    {data.playerOfMatch.ballsBowled > 0
                      ? ` · ${formatOvers(data.playerOfMatch.ballsBowled)}-${data.playerOfMatch.runsConceded}-${data.playerOfMatch.wickets}`
                      : ''}
                  </p>
                </div>
              </div>
              <FranchiseBadge
                code={data.playerOfMatch.franchiseCode}
                primaryColor={data.playerOfMatch.franchiseColor}
                textColor="#FFFFFF"
                size="md"
              />
            </div>
          )}

          {/* Mandatory Human Decision Alert Banner */}
          {match.status === 'in_progress' && pending && (
            <div className="bg-amber-500/12 border border-amber-500/45 rounded-xl p-5 space-y-4">
              <div>
                <p className="text-sm font-bold text-amber-200">
                  {pending.type === 'openers'
                    ? 'START OF INNINGS — Choose Opening Batters'
                    : pending.type === 'batter'
                      ? 'WICKET — Next Batter Decision Required'
                      : 'END OF OVER — Next Bowler Decision Required'}
                </p>
                <p className="text-xs text-amber-300 mt-0.5">{pending.reason}</p>
              </div>

              {isMyPendingDecision ? (
                pending.type === 'openers' ? (
                  <div className="space-y-4">
                    <p className="text-xs text-amber-200">
                      Select your <strong>Striker</strong> (first click) and <strong>Non-Striker</strong> (second click) from your Playing XI.
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {(pending.eligiblePlayerIds ?? []).map((pid) => {
                        const p = allPlayersMap.get(pid);
                        if (!p) return null;
                        const isStriker = openerStrikerId === pid;
                        const isNonStriker = openerNonStrikerId === pid;
                        return (
                          <button
                            key={pid}
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (isStriker) setOpenerStrikerId(null);
                              else if (isNonStriker) setOpenerNonStrikerId(null);
                              else if (!openerStrikerId) setOpenerStrikerId(pid);
                              else setOpenerNonStrikerId(pid);
                            }}
                            className={`p-3 rounded-lg border text-left transition-colors ${
                              isStriker
                                ? 'bg-[#0D6E4F] border-[#0D6E4F] text-white'
                                : isNonStriker
                                  ? 'bg-slate-700/90 border-emerald-500/60 text-white'
                                  : 'bg-[#142038] border-amber-500/45 hover:border-[#0D6E4F] text-slate-100'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-semibold">{p.name}</p>
                              {(isStriker || isNonStriker) && (
                                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-white/20">
                                  {isStriker ? 'Striker *' : 'Non-Striker'}
                                </span>
                              )}
                            </div>
                            <p
                              className={`text-xs mt-0.5 font-mono tabular-nums ${
                                isStriker || isNonStriker ? 'text-white/85' : 'text-slate-400'
                              }`}
                            >
                              {formatRole(p.role)} · BAT {p.battingRating}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={busy || !openerStrikerId || !openerNonStrikerId || openerStrikerId === openerNonStrikerId}
                        onClick={async () => {
                          if (!openerStrikerId || !openerNonStrikerId) return;
                          const res = await act(`/api/matches/${matchId}/openers`, {
                            strikerId: openerStrikerId,
                            nonStrikerId: openerNonStrikerId,
                          });
                          if (res) {
                            setOpenerStrikerId(null);
                            setOpenerNonStrikerId(null);
                          }
                        }}
                        className="px-5 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-xs font-semibold rounded-lg disabled:opacity-40"
                      >
                        Confirm Openers
                      </button>
                      {(openerStrikerId || openerNonStrikerId) && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpenerStrikerId(null);
                            setOpenerNonStrikerId(null);
                          }}
                          className="px-3 py-2 text-xs text-amber-200 hover:underline"
                        >
                          Reset Selection
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pending.type === 'bowler' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
                        <span>
                          {live?.lastBowlerId
                            ? `Previous over bowled by ${allPlayersMap.get(live.lastBowlerId)?.name ?? 'last bowler'} (cannot bowl back-to-back overs).`
                            : 'Choose your opening bowler.'}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => act(`/api/matches/${matchId}/auto-pick-bowler`)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700/90 hover:bg-slate-600 text-white text-xs font-semibold disabled:opacity-40 transition-colors"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                          Let AI Pick Bowler
                        </button>
                      </div>
                    )}
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {(() => {
                        const ids = [...(pending.eligiblePlayerIds ?? [])];
                        if (pending.type === 'bowler') {
                          ids.sort((a, b) => (allPlayersMap.get(b)?.bowlingRating ?? 0) - (allPlayersMap.get(a)?.bowlingRating ?? 0));
                        }
                        return ids.map((pid) => {
                          const p = allPlayersMap.get(pid);
                          if (!p) return null;
                          const bw = live?.bowlingStats[String(pid)];
                          const maxOv = Math.max(1, Math.ceil((live!.inningsNumber >= 3 ? 1 : match.oversLimit) / 5));
                          const oversLeft = Math.max(0, maxOv - Math.floor((bw?.balls ?? 0) / 6));
                          return (
                            <button
                              key={pid}
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                act(
                                  pending.type === 'batter'
                                    ? `/api/matches/${matchId}/next-batter`
                                    : `/api/matches/${matchId}/next-bowler`,
                                  { playerId: pid },
                                )
                              }
                              className="p-3 bg-[#142038] border border-amber-500/45 hover:border-[#0D6E4F] hover:bg-emerald-500/15 rounded-lg text-left transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-slate-100 truncate">{p.name}</p>
                                <span className="text-[11px] font-mono font-semibold text-slate-400 tabular-nums shrink-0">
                                  {pending.type === 'batter' ? `BAT ${p.battingRating}` : `BOWL ${p.bowlingRating}`}
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                                {formatRole(p.role)} ·{' '}
                                {pending.type === 'batter'
                                  ? `OVR ${p.overallRating}`
                                  : `${formatOvers(bw?.balls ?? 0)}-${bw?.runs ?? 0}-${bw?.wickets ?? 0} · Left ${oversLeft} ov`}
                              </p>
                            </button>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )
              ) : (
                <p className="text-xs font-medium text-amber-300">
                  Match is paused waiting for the opposing franchise owner to make their selection.
                </p>
              )}
            </div>
          )}

          {/* Skip Request Banner (Dual Approval!) */}
          {match.status === 'in_progress' && skipReq && (
            <div className="bg-sky-500/12 border border-sky-500/45 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-sky-200 font-medium">
                {isIncomingSkipReq
                  ? `Opponent requested to Skip ${skipReq.mode === 'over' ? 'Over' : 'Innings'}. Both owners must agree.`
                  : `Skip ${skipReq.mode === 'over' ? 'Over' : 'Innings'} request sent — waiting for opponent approval.`}
              </p>
              {isIncomingSkipReq && (
                <div className="flex items-center gap-2">
                  <button
                    disabled={busy}
                    onClick={() => handleSkipRespond(true)}
                    className="px-4 py-1.5 bg-[#0D6E4F] text-white text-xs font-semibold rounded-lg disabled:opacity-40"
                  >
                    {skippingMode ? 'Skipping...' : 'Approve Skip'}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => handleSkipRespond(false)}
                    className="px-4 py-1.5 border border-slate-700 bg-[#142038] text-slate-300 text-xs font-semibold rounded-lg disabled:opacity-40"
                  >
                    Decline
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Action Controls Bar */}
          {match.status === 'in_progress' && (myTeamId || canQuickSim) && (() => {
            const myAutoSim = Boolean(myTeamId && live?.autoSimTeams?.[String(myTeamId)]);
            return (
              <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-3 sm:p-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
                  {myTeamId && (
                    <>
                      <button
                        disabled={busy || Boolean(pending)}
                        onClick={() => act(`/api/matches/${matchId}/bowl`)}
                        className="col-span-2 sm:col-span-1 px-5 py-3 sm:py-2 bg-[#0D6E4F] hover:bg-[#09573E] active:scale-[0.98] text-white text-sm font-bold rounded-xl sm:rounded-lg disabled:opacity-40 whitespace-nowrap transition-all"
                      >
                        Bowl Next Ball
                      </button>
                      <button
                        disabled={busy || Boolean(skipReq)}
                        onClick={() => handleSkipAction('over')}
                        className="px-3 sm:px-4 py-2.5 sm:py-2 border border-slate-700 hover:bg-slate-800/80 text-slate-200 text-xs font-semibold rounded-xl sm:rounded-lg disabled:opacity-40 whitespace-nowrap"
                      >
                        {skippingMode === 'over' ? 'Skipping...' : 'Skip Over'}
                      </button>
                      <button
                        disabled={busy || Boolean(skipReq)}
                        onClick={() => handleSkipAction('innings')}
                        className="px-3 sm:px-4 py-2.5 sm:py-2 border border-slate-700 hover:bg-slate-800/80 text-slate-200 text-xs font-semibold rounded-xl sm:rounded-lg disabled:opacity-40 whitespace-nowrap"
                      >
                        {skippingMode === 'innings' ? 'Skipping...' : 'Skip Innings'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => act(`/api/matches/${matchId}/auto-sim`, { enabled: !myAutoSim })}
                        className={`col-span-2 sm:col-span-1 px-3.5 py-2.5 sm:py-2 border text-xs font-semibold rounded-xl sm:rounded-lg disabled:opacity-40 whitespace-nowrap ${
                          myAutoSim
                            ? 'bg-amber-500/12 border-amber-500/45 text-amber-200 hover:bg-amber-500/20'
                            : 'bg-[#142038] border-slate-700 text-slate-300 hover:bg-slate-800/80'
                        }`}
                      >
                        {myAutoSim ? 'Auto-Sim My Decisions: ON' : 'Auto-Sim My Decisions'}
                      </button>
                    </>
                  )}
                  {canQuickSim && (
                    <button
                      disabled={busy}
                      onClick={handleQuickSim}
                      className="col-span-2 sm:col-span-1 px-4 py-2.5 sm:py-2 bg-slate-700/90 hover:bg-slate-600 text-white text-xs font-semibold rounded-xl sm:rounded-lg disabled:opacity-40 whitespace-nowrap"
                    >
                      {busy ? 'Simulating...' : 'Quick Sim AI'}
                    </button>
                  )}
                </div>
                {myAutoSim && (
                  <span className="text-[11px] font-medium text-amber-300">
                    AI handles your openers, batters, bowlers &amp; field placement.
                  </span>
                )}
              </div>
            );
          })()}

          {/* Always-visible urgent action banner if viewing Scorecard/Commentary during your turn */}
          {match.status === 'in_progress' && pending && myTeamId === pending.teamId && subTab !== 'live' && (
            <div className="rounded-xl bg-amber-500/15 border-2 border-amber-400/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs sm:text-sm font-bold text-amber-200">
                Your Turn: {pending.type === 'bowler' ? 'Select your next bowler' : pending.type === 'batter' ? 'Send in your next batter' : 'Pick your opening pair'}!
              </p>
              <button
                type="button"
                onClick={() => setSubTab('live')}
                className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold whitespace-nowrap"
              >
                {pending.type === 'bowler' ? 'Pick Bowler Now' : 'Make Decision'}
              </button>
            </div>
          )}

          {/* Sub Tabs */}
          <div className="flex items-center gap-2 border-b border-cyan-500/20 pb-2 overflow-x-auto no-scrollbar">
            {(['live', 'scorecard', 'commentary'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setSubTab(t)}
                className={`px-4 py-2 sm:py-1.5 text-xs font-semibold rounded-lg capitalize whitespace-nowrap shrink-0 ${
                  subTab === t ? 'bg-cyan-500/25 border border-cyan-400/45 text-cyan-100' : 'text-slate-400 hover:bg-slate-700/60 border border-transparent'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {/* LIVE CREASE VIEW */}
          {subTab === 'live' && live && (() => {
            const myAutoSim = Boolean(myTeamId && live.autoSimTeams?.[String(myTeamId)]);
            const myLineup = myTeamId ? lineups.find((l) => l.teamId === myTeamId) : null;
            const mySquadForImpact =
              myTeamId && myTeamId === match.homeTeamId ? data.homeSquad : data.awaySquad;
            const myBenchFallbackIds = myLineup
              ? mySquadForImpact
                  .filter((p) => !myLineup.playingXiIds.includes(p.id))
                  .map((p) => p.id)
              : [];
            const myContenderIds =
              myLineup?.impactPoolIds && myLineup.impactPoolIds.length > 0
                ? myLineup.impactPoolIds.filter((pid) => !myLineup.playingXiIds.includes(pid))
                : myLineup?.impactPlayerId && !myLineup.playingXiIds.includes(myLineup.impactPlayerId)
                  ? [myLineup.impactPlayerId]
                  : myBenchFallbackIds;
            const impactUsedInId = myTeamId ? live.impactUsedByTeam?.[String(myTeamId)] ?? null : null;
            const impactUsedOutId = myTeamId ? live.impactOutByTeam?.[String(myTeamId)] ?? null : null;
            const alreadyUsedImpact = Boolean(impactUsedInId);
            const subOutOptions = (myLineup?.playingXiIds ?? [])
              .filter((pid) => {
                if (live.dismissedIds.includes(pid)) return false;
                if (live.strikerId === pid || live.nonStrikerId === pid) return false;
                const bs = live.battingStats[String(pid)];
                if (bs && bs.balls > 0) return false;
                if (live.currentBowlerId === pid && live.currentOverBalls.length > 0) return false;
                return true;
              })
              .map((pid) => allPlayersMap.get(pid))
              .filter((p): p is Player => Boolean(p));
            const subInOptions = myContenderIds
              .map((pid) => allPlayersMap.get(pid))
              .filter((p): p is Player => Boolean(p));
            const selectedOutPlayer = allPlayersMap.get(impactOutId) ?? null;
            const selectedInPlayer = allPlayersMap.get(impactInId) ?? null;
            const currentOverseasInXi = (myLineup?.playingXiIds ?? [])
              .filter((pid) => allPlayersMap.get(pid)?.isOverseas).length;
            const wouldExceedOverseas = Boolean(
              selectedInPlayer?.isOverseas &&
                selectedOutPlayer &&
                !selectedOutPlayer.isOverseas &&
                currentOverseasInXi >= 4,
            );
            const canUseImpact =
              match.status === 'in_progress' &&
              Boolean(data.impactPlayerEnabled) &&
              Boolean(myTeamId) &&
              !alreadyUsedImpact &&
              subInOptions.length > 0 &&
              subOutOptions.length > 0 &&
              Boolean(myLineup);

            const prevBatRows =
              prevInningsSnapshot
                ? [...stats]
                    .filter(
                      (s) =>
                        s.stat.teamId === prevInningsSnapshot.battingTeamId &&
                        (s.stat.ballsFaced > 0 || s.stat.runsScored > 0 || s.stat.isOut),
                    )
                    .sort((a, b) => (a.stat.battingPosition ?? 99) - (b.stat.battingPosition ?? 99))
                : [];
            const prevBowlRows =
              prevInningsSnapshot
                ? stats.filter(
                    (s) => s.stat.teamId === prevInningsSnapshot.bowlingTeamId && s.stat.ballsBowled > 0,
                  )
                : [];
            const prevExtras = prevInningsSnapshot?.extras ?? { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
            const prevExtrasTotal = prevExtras.wides + prevExtras.noBalls + prevExtras.byes + prevExtras.legByes;
            const prevRunRate =
              prevInningsSnapshot && prevInningsSnapshot.legalBalls > 0
                ? (prevInningsSnapshot.runs / (prevInningsSnapshot.legalBalls / 6)).toFixed(2)
                : '0.00';

            return (
              <div className="space-y-6">
                {showPrevInningsRecap && prevInningsSnapshot && (
                  <div className="bg-[#142038] border border-amber-400/35 rounded-xl overflow-hidden">
                    <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-amber-500/15 via-[#142038] to-[#0F192D] border-b border-amber-400/25 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        {prevBattingTeam && (
                          <FranchiseBadge
                            code={prevBattingTeam.franchise.code}
                            primaryColor={prevBattingTeam.franchise.primaryColor}
                            textColor={prevBattingTeam.franchise.textColor}
                            size="sm"
                          />
                        )}
                        <div>
                          <div className="flex items-center gap-2">
                            <History className="w-4 h-4 text-amber-300" />
                            <h3 className="text-sm font-bold text-slate-100">
                              Previous Innings Complete — {prevBattingTeam?.franchise.name ?? 'Batting Team'}
                            </h3>
                          </div>
                          <p className="text-[11px] text-amber-200/85 mt-0.5">
                            Showing previous innings scorecard & balls until the first ball of Innings {live.inningsNumber} is delivered.
                          </p>
                        </div>
                      </div>
                      <div className="text-left sm:text-right">
                        <p className="text-lg font-mono font-bold tabular-nums text-white">
                          {prevInningsSnapshot.runs}/{prevInningsSnapshot.wickets}{' '}
                          <span className="text-xs font-medium text-slate-300">
                            ({formatOvers(prevInningsSnapshot.legalBalls)} ov · RR {prevRunRate})
                          </span>
                        </p>
                        <p className="text-[11px] font-mono text-slate-300">
                          Extras: {prevExtrasTotal} (w {prevExtras.wides}, nb {prevExtras.noBalls}, b {prevExtras.byes}, lb {prevExtras.legByes})
                        </p>
                      </div>
                    </div>

                    <div className="grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-cyan-500/15">
                      <div className="overflow-x-auto">
                        <div className="px-4 py-2 bg-[#0F192D]/60 border-b border-cyan-500/15 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Batting ({prevBattingTeam?.franchise.code})
                        </div>
                        <table className="w-full text-xs sm:text-sm">
                          <thead className="bg-[#0F192D]/85 border-b border-cyan-500/15 text-[11px] text-slate-400 text-left">
                            <tr>
                              <th className="py-2 px-3">Batter</th>
                              <th className="py-2 px-2">Dismissal</th>
                              <th className="py-2 px-2 text-right">R</th>
                              <th className="py-2 px-2 text-right">B</th>
                              <th className="py-2 px-2 text-right">4s</th>
                              <th className="py-2 px-2 text-right">6s</th>
                              <th className="py-2 px-3 text-right">SR</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-cyan-500/10">
                            {prevBatRows.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="py-4 text-center text-xs text-slate-400">
                                  No batting entries recorded.
                                </td>
                              </tr>
                            ) : (
                              prevBatRows.map((r) => {
                                const sr = r.stat.ballsFaced > 0 ? ((r.stat.runsScored / r.stat.ballsFaced) * 100).toFixed(1) : '0.0';
                                return (
                                  <tr key={r.player.id}>
                                    <td className="py-2 px-3 font-medium text-slate-100 whitespace-nowrap">{r.player.name}</td>
                                    <td className="py-2 px-2 text-[11px] text-slate-400 max-w-[140px] truncate" title={r.stat.dismissalText}>
                                      {r.stat.dismissalText}
                                    </td>
                                    <td className="py-2 px-2 text-right font-mono font-bold tabular-nums text-white">{r.stat.runsScored}</td>
                                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-300">{r.stat.ballsFaced}</td>
                                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-300">{r.stat.fours}</td>
                                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-300">{r.stat.sixes}</td>
                                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">{sr}</td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>

                      <div className="overflow-x-auto">
                        <div className="px-4 py-2 bg-[#0F192D]/60 border-b border-cyan-500/15 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Bowling ({prevBowlingTeam?.franchise.code})
                        </div>
                        <table className="w-full text-xs sm:text-sm">
                          <thead className="bg-[#0F192D]/85 border-b border-cyan-500/15 text-[11px] text-slate-400 text-left">
                            <tr>
                              <th className="py-2 px-3">Bowler</th>
                              <th className="py-2 px-2 text-right">O</th>
                              <th className="py-2 px-2 text-right">M</th>
                              <th className="py-2 px-2 text-right">R</th>
                              <th className="py-2 px-2 text-right">W</th>
                              <th className="py-2 px-3 text-right">Econ</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-cyan-500/10">
                            {prevBowlRows.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="py-4 text-center text-xs text-slate-400">
                                  No bowling figures recorded.
                                </td>
                              </tr>
                            ) : (
                              prevBowlRows.map((r) => (
                                <tr key={r.player.id}>
                                  <td className="py-2 px-3 font-medium text-slate-100 whitespace-nowrap">{r.player.name}</td>
                                  <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-300">{formatOvers(r.stat.ballsBowled)}</td>
                                  <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-300">{r.stat.maidens}</td>
                                  <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-300">{r.stat.runsConceded}</td>
                                  <td className="py-2 px-2 text-right font-mono font-bold tabular-nums text-emerald-300">{r.stat.wickets}</td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                                    {(r.stat.runsConceded / (r.stat.ballsBowled / 6)).toFixed(2)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {prevOversGrouped.length > 0 && (
                      <div className="border-t border-cyan-500/15 px-4 py-3 bg-[#0F192D]/50 space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Previous Innings Over-by-Over Balls ({prevInningsDeliveries.length} deliveries)
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {prevOversGrouped.map(([overNum, balls]) => {
                            const overRuns = balls.reduce((sum, b) => sum + b.totalRuns, 0);
                            const overWkts = balls.filter((b) => b.isWicket).length;
                            const bowlerName = allPlayersMap.get(balls[0].bowlerId)?.name ?? `#${balls[0].bowlerId}`;
                            return (
                              <div
                                key={overNum}
                                className="rounded-lg border border-cyan-500/20 bg-[#142038] px-2.5 py-2 space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-3 text-[10px]">
                                  <span className="font-mono font-bold text-cyan-300">Ov {overNum + 1}</span>
                                  <span className="text-slate-400 truncate max-w-[110px]">{bowlerName}</span>
                                  <span className="font-mono font-semibold text-slate-200">
                                    {overRuns}/{overWkts}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 flex-wrap font-mono text-[10px]">
                                  {balls.map((d) => {
                                    const tag = formatDeliveryChip(d);
                                    return (
                                      <span
                                        key={d.id}
                                        title={d.commentary}
                                        className={`min-w-6 h-6 px-1 rounded border flex items-center justify-center font-bold ${ballChipClass(tag, false)}`}
                                      >
                                        {tag}
                                      </span>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid lg:grid-cols-2 gap-6">
                  <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
                    <div className="px-5 py-3 border-b border-cyan-500/20 text-sm font-bold text-slate-100">
                      At the Crease ({battingTeam?.franchise.shortName})
                    </div>
                    <table className="w-full text-sm">
                      <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                        <tr>
                          <th className="py-2 px-4">Batter</th>
                          <th className="py-2 px-2 text-right">R</th>
                          <th className="py-2 px-2 text-right">B</th>
                          <th className="py-2 px-2 text-right">4s</th>
                          <th className="py-2 px-2 text-right">6s</th>
                          <th className="py-2 px-4 text-right">SR</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-cyan-500/15">
                        {[live.strikerId, live.nonStrikerId].filter((x): x is number => x !== null).map((pid, idx) => {
                          const st = live.battingStats[String(pid)];
                          const p = allPlayersMap.get(pid);
                          const sr = st && st.balls > 0 ? ((st.runs / st.balls) * 100).toFixed(1) : '0.0';
                          return (
                            <tr key={pid}>
                              <td className="py-2.5 px-4 font-semibold text-slate-100">
                                {p?.name ?? `#${pid}`}{idx === 0 ? ' *' : ''}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono font-bold tabular-nums">{st?.runs ?? 0}</td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums">{st?.balls ?? 0}</td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums">{st?.fours ?? 0}</td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums">{st?.sixes ?? 0}</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">{sr}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
                    <div className="px-5 py-3 border-b border-cyan-500/20 text-sm font-bold text-slate-100">
                      Current Bowler ({bowlingTeam?.franchise.shortName})
                    </div>
                    <table className="w-full text-sm">
                      <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                        <tr>
                          <th className="py-2 px-4">Bowler</th>
                          <th className="py-2 px-2 text-right">O</th>
                          <th className="py-2 px-2 text-right">R</th>
                          <th className="py-2 px-2 text-right">W</th>
                          <th className="py-2 px-4 text-right">Econ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {live.currentBowlerId ? (() => {
                          const bw = live.bowlingStats[String(live.currentBowlerId)];
                          const p = allPlayersMap.get(live.currentBowlerId);
                          const econ = bw && bw.balls > 0 ? (bw.runs / (bw.balls / 6)).toFixed(2) : '0.00';
                          return (
                            <tr>
                              <td className="py-3 px-4 font-semibold text-slate-100">{p?.name ?? `#${live.currentBowlerId}`}</td>
                              <td className="py-3 px-2 text-right font-mono tabular-nums">{formatOvers(bw?.balls ?? 0)}</td>
                              <td className="py-3 px-2 text-right font-mono tabular-nums">{bw?.runs ?? 0}</td>
                              <td className="py-3 px-2 text-right font-mono font-bold tabular-nums">{bw?.wickets ?? 0}</td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">{econ}</td>
                            </tr>
                          );
                        })() : (
                          <tr><td colSpan={5} className="py-4 text-center text-xs text-slate-400">Awaiting bowler selection.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Head-to-Head Matchup Card */}
                {activeH2h && (() => {
                  const h2hBatter = allPlayersMap.get(activeH2h.batterId);
                  const h2hBowler = allPlayersMap.get(activeH2h.bowlerId);
                  const batterPct = Math.max(10, Math.min(90, Math.round(activeH2h.batterEdgePct)));
                  const bowlerPct = 100 - batterPct;

                  return (
                    <div className="bg-[#142038] border border-cyan-500/25 rounded-xl overflow-hidden">
                      <div className="px-4 sm:px-5 py-3 bg-[#0F192D]/85 border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Crosshair className="w-4 h-4 text-cyan-300" />
                          <span className="text-sm font-bold text-slate-100">Head-to-Head Matchup</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/15 border border-cyan-400/35 text-cyan-200">
                            {activeH2h.phaseLabel}
                          </span>
                        </div>
                        {headToHeadEntries.length > 1 && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {headToHeadEntries.map((entry) => {
                              const p = allPlayersMap.get(entry.batterId);
                              const active = entry.batterId === activeH2h.batterId;
                              return (
                                <button
                                  key={entry.batterId}
                                  type="button"
                                  onClick={() => setSelectedH2hBatterId(entry.batterId)}
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-100'
                                      : 'bg-slate-800/70 border-slate-700 text-slate-400 hover:text-slate-200'
                                  }`}
                                >
                                  {p?.name ?? `#${entry.batterId}`}{entry.isStriker ? ' *' : ''}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-base font-bold text-white">
                              {h2hBatter?.name ?? `#${activeH2h.batterId}`}{' '}
                              <span className="text-xs font-semibold text-slate-400 mx-1">vs</span>{' '}
                              {h2hBowler?.name ?? `#${activeH2h.bowlerId}`}
                            </p>
                            <p className="text-[11px] text-slate-400 mt-0.5">{activeH2h.styleTag}</p>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                              batterPct >= 56
                                ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                                : bowlerPct >= 56
                                  ? 'bg-rose-500/15 border-rose-400/45 text-rose-200'
                                  : 'bg-amber-500/15 border-amber-400/45 text-amber-200'
                            }`}
                          >
                            {activeH2h.verdict}
                          </span>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="text-emerald-300 font-semibold">
                              Batter Edge {batterPct}%
                            </span>
                            <span className="text-rose-300 font-semibold">
                              Bowler Edge {bowlerPct}%
                            </span>
                          </div>
                          <div className="h-2.5 rounded-full overflow-hidden bg-slate-800 flex">
                            <div
                              className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-300"
                              style={{ width: `${batterPct}%` }}
                            />
                            <div
                              className="h-full bg-gradient-to-r from-amber-400 to-rose-500 transition-all duration-300"
                              style={{ width: `${bowlerPct}%` }}
                            />
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">{activeH2h.insight}</p>
                        </div>

                        <div className="grid md:grid-cols-3 gap-3">
                          <div className="rounded-lg border border-cyan-500/20 bg-[#0F192D]/75 p-3 space-y-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">This Match</p>
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-xl font-mono font-bold text-white tabular-nums">
                                {activeH2h.today.runs}
                                <span className="text-xs font-normal text-slate-400 ml-1">({activeH2h.today.balls}b)</span>
                              </span>
                              <span className="text-xs font-mono text-emerald-300 tabular-nums">
                                SR {activeH2h.today.sr.toFixed(1)}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-300 font-mono">
                              <span>{activeH2h.today.fours}×4</span>
                              <span>{activeH2h.today.sixes}×6</span>
                              <span>Dots {activeH2h.today.dotPct}%</span>
                              <span className={activeH2h.today.wickets > 0 ? 'text-rose-300 font-bold' : ''}>
                                {activeH2h.today.wickets}W
                              </span>
                            </div>
                            {activeH2h.today.recentBalls.length > 0 && (
                              <div className="flex items-center gap-1 flex-wrap pt-1">
                                {activeH2h.today.recentBalls.map((tag, i) => (
                                  <span
                                    key={i}
                                    className={`min-w-6 h-5 px-1 rounded border flex items-center justify-center font-mono text-[10px] font-bold ${ballChipClass(tag, false)}`}
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="rounded-lg border border-cyan-500/20 bg-[#0F192D]/75 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">Tournament H2H</p>
                              <span className="text-[10px] text-slate-400 font-mono">
                                {activeH2h.tournament.matchesFaced} {activeH2h.tournament.matchesFaced === 1 ? 'match' : 'matches'}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-xl font-mono font-bold text-white tabular-nums">
                                {activeH2h.tournament.runs}
                                <span className="text-xs font-normal text-slate-400 ml-1">({activeH2h.tournament.balls}b)</span>
                              </span>
                              <span className="text-xs font-mono text-amber-200 tabular-nums">
                                SR {activeH2h.tournament.sr.toFixed(1)}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-300 font-mono">
                              <span>
                                Avg {activeH2h.tournament.avg !== null ? activeH2h.tournament.avg.toFixed(1) : '—'}
                              </span>
                              <span>Dots {activeH2h.tournament.dotPct}%</span>
                              <span className={activeH2h.tournament.wickets > 0 ? 'text-rose-300 font-bold' : ''}>
                                {activeH2h.tournament.wickets}W
                              </span>
                            </div>
                            {activeH2h.tournament.recentBalls.length > 0 && (
                              <div className="flex items-center gap-1 flex-wrap pt-1">
                                {activeH2h.tournament.recentBalls.map((tag, i) => (
                                  <span
                                    key={i}
                                    className={`min-w-6 h-5 px-1 rounded border flex items-center justify-center font-mono text-[10px] font-bold ${ballChipClass(tag, false)}`}
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="rounded-lg border border-cyan-500/20 bg-[#0F192D]/75 p-3 space-y-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-300">Season & Career Form</p>
                            <div className="space-y-1.5 text-[11px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-300 truncate">{h2hBatter?.name ?? 'Batter'}</span>
                                <span className="font-mono text-emerald-300 whitespace-nowrap">
                                  {activeH2h.batterForm.tournamentRuns}r · SR {activeH2h.batterForm.tournamentSr.toFixed(0)}
                                </span>
                              </div>
                              <p className="text-[10px] font-mono text-slate-400">
                                Career: {activeH2h.batterForm.careerRuns}r · SR {activeH2h.batterForm.careerSr.toFixed(1)} · {activeH2h.batterForm.tournamentMatches} mat
                              </p>
                              <div className="border-t border-slate-700/70 pt-1.5 flex items-center justify-between gap-2">
                                <span className="text-slate-300 truncate">{h2hBowler?.name ?? 'Bowler'}</span>
                                <span className="font-mono text-rose-300 whitespace-nowrap">
                                  {activeH2h.bowlerForm.tournamentWickets}w · Ec {activeH2h.bowlerForm.tournamentEcon.toFixed(2)}
                                </span>
                              </div>
                              <p className="text-[10px] font-mono text-slate-400">
                                Career: {activeH2h.bowlerForm.careerWickets}w · Ec {activeH2h.bowlerForm.careerEcon.toFixed(2)} · {activeH2h.bowlerForm.tournamentMatches} mat
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Live Impact Player Status / Substitution Bar */}
                {alreadyUsedImpact && impactUsedInId && (
                  <div className="bg-emerald-500/10 border border-emerald-400/35 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-emerald-300">Impact Player Used</span>
                    <span className="text-slate-200">
                      <strong className="text-white">{allPlayersMap.get(impactUsedInId)?.name ?? `#${impactUsedInId}`}</strong>{' '}
                      ({formatRole(allPlayersMap.get(impactUsedInId)?.role ?? 'batter')})
                      {impactUsedOutId && (
                        <>
                          {' '}replaced{' '}
                          <strong className="text-slate-300">{allPlayersMap.get(impactUsedOutId)?.name ?? `#${impactUsedOutId}`}</strong>
                        </>
                      )}
                    </span>
                  </div>
                )}

                {canUseImpact && (
                  <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-slate-100">Use Impact Player Substitute</p>
                        <p className="text-[11px] text-slate-400">
                          Swap an unbatted XI player with a bench contender (max 4 overseas in XI).
                          {currentOverseasInXi >= 4 && (
                            <span className="ml-1 text-amber-300">Currently 4/4 overseas in XI.</span>
                          )}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={impactOutId}
                          onChange={(e) => setImpactOutId(Number(e.target.value))}
                          className="px-2.5 py-1.5 text-xs border border-slate-700 rounded-lg bg-[#0F192D]"
                        >
                          <option value={0}>Player Out...</option>
                          {subOutOptions.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatRole(p.role)}{p.isOverseas ? ' · OS' : ' · IND'})
                            </option>
                          ))}
                        </select>
                        <select
                          value={impactInId}
                          onChange={(e) => setImpactInId(Number(e.target.value))}
                          className="px-2.5 py-1.5 text-xs border border-slate-700 rounded-lg bg-[#0F192D]"
                        >
                          <option value={0}>Impact Sub In...</option>
                          {subInOptions.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatRole(p.role)} · {p.overallRating}{p.isOverseas ? ' · OS' : ' · IND'})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy || !impactOutId || !impactInId || wouldExceedOverseas}
                          onClick={async () => {
                            const res = await act(`/api/matches/${matchId}/impact-sub`, {
                              playerOutId: impactOutId,
                              playerInId: impactInId,
                            });
                            if (res) {
                              setImpactOutId(0);
                              setImpactInId(0);
                              setStatusNotice('Impact Player substitution applied.');
                            }
                          }}
                          className="px-3.5 py-1.5 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-xs font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
                        >
                          Apply Sub
                        </button>
                      </div>
                    </div>
                    {wouldExceedOverseas && (
                      <p className="text-[11px] text-amber-300">
                        Cannot replace a domestic player with an overseas Impact Sub when 4 overseas players are already in your XI. Choose an overseas Player Out or a domestic Impact Sub In.
                      </p>
                    )}
                  </div>
                )}

                {/* Interactive Field Placement Visualizer */}
                <FieldVisualizer
                  placement={live.fieldPlacement}
                  fieldSetting={live.fieldSetting}
                  currentOver={Math.floor(live.legalBalls / 6)}
                  oversLimit={match.oversLimit}
                  isSuperOver={live.inningsNumber >= 3}
                  canEdit={Boolean(match.status === 'in_progress' && myTeamId && myTeamId === live.bowlingTeamId && !myAutoSim)}
                  busy={busy}
                  onSavePreset={(preset: FieldPreset) => act(`/api/matches/${matchId}/field`, { fieldSetting: preset })}
                  onSavePlacement={(placement: FieldPlacement) => act(`/api/matches/${matchId}/field`, { fieldPlacement: placement })}
                />
              </div>
            );
          })()}

          {/* FULL SCORECARD */}
          {subTab === 'scorecard' && (
            <div className="space-y-6">
              {[homeTeam, awayTeam].filter((t): t is TeamWithFranchise => Boolean(t)).map((tw) => {
                const batRows = stats.filter((s) => s.stat.teamId === tw.team.id && (s.stat.ballsFaced > 0 || s.stat.runsScored > 0 || s.stat.isOut));
                const bowlRows = stats.filter((s) => s.stat.teamId === tw.team.id && s.stat.ballsBowled > 0);
                return (
                  <div key={tw.team.id} className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-cyan-500/20 font-bold text-slate-100 text-sm">
                      {tw.franchise.name} — Scorecard
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                          <tr>
                            <th className="py-2 px-4">Batter</th>
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-2 text-right">R</th>
                            <th className="py-2 px-2 text-right">B</th>
                            <th className="py-2 px-2 text-right">4s</th>
                            <th className="py-2 px-4 text-right">6s</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-cyan-500/15">
                          {batRows.length === 0 ? (
                            <tr><td colSpan={6} className="py-4 text-center text-xs text-slate-400">Innings scorecard saves automatically at innings completion.</td></tr>
                          ) : (
                            batRows.map((r) => (
                              <tr key={r.player.id}>
                                <td className="py-2 px-4 font-medium text-slate-100">{r.player.name}</td>
                                <td className="py-2 px-3 text-xs text-slate-400">{r.stat.dismissalText}</td>
                                <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums">{r.stat.runsScored}</td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums">{r.stat.ballsFaced}</td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums">{r.stat.fours}</td>
                                <td className="py-2 px-4 text-right font-mono tabular-nums">{r.stat.sixes}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                    {bowlRows.length > 0 && (
                      <div className="border-t border-cyan-500/20 overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                            <tr>
                              <th className="py-2 px-4">Bowler</th>
                              <th className="py-2 px-2 text-right">O</th>
                              <th className="py-2 px-2 text-right">M</th>
                              <th className="py-2 px-2 text-right">R</th>
                              <th className="py-2 px-2 text-right">W</th>
                              <th className="py-2 px-4 text-right">Econ</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-cyan-500/15">
                            {bowlRows.map((r) => (
                              <tr key={r.player.id}>
                                <td className="py-2 px-4 font-medium text-slate-100">{r.player.name}</td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums">{formatOvers(r.stat.ballsBowled)}</td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums">{r.stat.maidens}</td>
                                <td className="py-2 px-2 text-right font-mono tabular-nums">{r.stat.runsConceded}</td>
                                <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums">{r.stat.wickets}</td>
                                <td className="py-2 px-4 text-right font-mono tabular-nums">
                                  {(r.stat.runsConceded / (r.stat.ballsBowled / 6)).toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* COMMENTARY LOG */}
          {subTab === 'commentary' && (
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl divide-y divide-cyan-500/15">
              {deliveries.length === 0 ? (
                <p className="p-6 text-xs text-slate-400 text-center">No deliveries bowled yet.</p>
              ) : (
                deliveries.map((d) => (
                  <div key={d.id} className="px-4 py-3 flex items-start gap-4 text-sm">
                    <span className="font-mono text-xs text-slate-400 w-10 shrink-0 pt-0.5 tabular-nums">
                      {d.overNumber}.{d.ballInOver}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className={d.isWicket ? 'font-semibold text-red-400' : 'text-slate-200'}>{d.commentary}</p>
                      <p className="text-xs text-slate-400 font-mono mt-0.5">{d.scoreAfter}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* CHAT SESSIONS: Private Match Chat & League Chat */}
      {dbUser && (
        <section className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-3 border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {canAccessPrivateChat && (
                <button
                  type="button"
                  onClick={() => {
                    setChatTab('private');
                    setChatError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    chatTab === 'private' ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  Private Match Chat
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setChatTab('league');
                  setChatError(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  chatTab === 'league' ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                League Chat
              </button>
            </div>
            <span className="text-[11px] text-slate-400">
              {chatTab === 'private'
                ? 'Private · Participating owners & host only'
                : `${tournamentName} · All league participants`}
            </span>
          </div>

          <div className="p-4 space-y-2.5 min-h-[180px] max-h-[300px] overflow-y-auto">
            {(chatTab === 'private' ? privateMsgs : leagueMsgs).length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-8">
                {chatTab === 'private'
                  ? 'Private match channel ready. Only the match owners and host can see messages here.'
                  : 'No league messages yet. Say hello to the league!'}
              </p>
            ) : (
              (chatTab === 'private' ? privateMsgs : leagueMsgs).map((m) => {
                const isMe = dbUser.id === m.userId;
                const timeLabel = m.createdAt
                  ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : '';
                return (
                  <div key={m.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-0.5">
                      <span className="font-semibold text-slate-200">{m.displayName}</span>
                      {timeLabel && <span>{timeLabel}</span>}
                    </div>
                    <div
                      className={`px-3 py-1.5 rounded-lg text-sm max-w-[85%] ${
                        isMe ? 'bg-[#0D6E4F] text-white' : 'bg-slate-800/80 text-slate-100'
                      }`}
                    >
                      {m.body}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {chatError && (
            <div className="px-4 py-1.5 text-xs text-red-400 bg-red-500/12 border-t border-red-500/30">{chatError}</div>
          )}

          {(chatTab === 'private' ? canAccessPrivateChat : canPostLeague) && (
            <form onSubmit={handleSendChat} className="p-3 border-t border-cyan-500/20 flex items-center gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={
                  chatTab === 'private'
                    ? 'Send a private message in this match...'
                    : 'Write a message to the league...'
                }
                className="flex-1 px-3 py-2 text-sm border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35"
              />
              <button
                type="submit"
                className="p-2.5 bg-[#0D6E4F] hover:bg-[#09573E] text-white rounded-lg"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          )}
        </section>
      )}

      {/* Final Match Winner Glimpse Modal (NO victory/defeat sound — video starts automatically) */}
      {showFinalGlimpse && match.stage === 'final' && match.status === 'completed' && (() => {
        const winnerWrap =
          match.winnerTeamId === homeTeam?.team.id
            ? homeTeam
            : match.winnerTeamId === awayTeam?.team.id
              ? awayTeam
              : null;
        const dismissFinalGlimpse = (targetPath?: string) => {
          try {
            window.sessionStorage.setItem(`powerplay_final_glimpse_seen_${match.tournamentId}_${match.id}`, '1');
          } catch {
            // ignore
          }
          setShowFinalGlimpse(false);
          if (targetPath) onNavigate(targetPath);
        };
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm overflow-y-auto"
            onClick={() => dismissFinalGlimpse()}
          >
            <div
              className="relative w-full max-w-3xl rounded-2xl border border-amber-400/50 bg-[#0D1628] shadow-2xl overflow-hidden my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => dismissFinalGlimpse()}
                className="absolute top-3 right-3 z-10 p-2 rounded-full bg-black/70 hover:bg-black/90 text-white"
                aria-label="Exit winner glimpse"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="p-5 sm:p-6 bg-gradient-to-br from-amber-500/20 via-[#0D1628] to-emerald-500/15 text-center space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex flex-col items-center gap-1.5">
                  <Sparkles className="w-8 h-8 text-amber-300" />
                  <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300">
                    {data.tournamentName ?? 'Tournament'} · Final Champions
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-white">
                    {winnerWrap?.franchise.name ?? 'Tournament Champion'}
                  </h2>
                  {match.resultSummary && (
                    <p className="text-xs text-slate-300">{match.resultSummary}</p>
                  )}
                </div>

                {winnerGlimpse && !(winnerGlimpse.mimeType.startsWith('video/') && finalVideoFailed) ? (
                  <div className="relative rounded-xl overflow-hidden border border-amber-400/45 bg-black">
                    {winnerGlimpse.mimeType.startsWith('video/') ? (
                      <>
                        <video
                          ref={finalVideoRef}
                          src={winnerGlimpse.url}
                          autoPlay
                          controls
                          loop
                          playsInline
                          muted={finalVideoMuted}
                          onError={() => setFinalVideoFailed(true)}
                          className="w-full max-h-[50vh] object-contain bg-black"
                        />
                        {finalVideoMuted && (
                          <button
                            type="button"
                            onClick={() => {
                              const vid = finalVideoRef.current;
                              if (vid) {
                                vid.muted = false;
                                setFinalVideoMuted(false);
                                vid.play().catch(() => {});
                              }
                            }}
                            className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold shadow"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            Tap for Video Sound
                          </button>
                        )}
                      </>
                    ) : (
                      <img
                        src={winnerGlimpse.url}
                        alt="Tournament Winner Glimpse"
                        className="w-full max-h-[50vh] object-contain bg-black"
                      />
                    )}
                  </div>
                ) : (
                  <div className="py-10 px-6 rounded-xl border border-amber-400/35 bg-amber-500/10 space-y-2">
                    <Sparkles className="w-8 h-8 text-amber-300 mx-auto" />
                    <p className="text-lg font-bold text-amber-100">
                      {winnerWrap?.franchise.name ?? 'Champions'} lifted the trophy!
                    </p>
                    <p className="text-xs text-slate-300">
                      {finalVideoFailed
                        ? 'This browser could not decode the uploaded video format. Exit below to explore tournament stats, points table, and Player of the Tournament.'
                        : 'Exit below to view tournament stats, points table, and Player of the Tournament.'}
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => dismissFinalGlimpse(`/tournaments/${match.tournamentId}?tab=stats`)}
                    className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-bold"
                  >
                    Stats &amp; Player of the Tournament
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissFinalGlimpse(`/tournaments/${match.tournamentId}?tab=standings`)}
                    className="px-4 py-2.5 rounded-xl bg-cyan-500/20 border border-cyan-400/45 hover:bg-cyan-500/30 text-cyan-100 text-xs sm:text-sm font-semibold"
                  >
                    Points Table
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissFinalGlimpse()}
                    className="px-4 py-2.5 rounded-xl border border-slate-600 hover:bg-slate-800 text-slate-200 text-xs sm:text-sm font-semibold"
                  >
                    Exit View
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
