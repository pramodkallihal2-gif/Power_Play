import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Award, Check, Copy, MessageCircle, Send, Sparkles, Trophy, Volume2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useVoice } from '../context/VoiceContext.tsx';
import { apiJson } from '../lib/firebase.ts';
import { formatNrr, formatStage } from '../lib/format.ts';
import { getWinnerGlimpseInfo, refreshCustomAudioMeta, stopAllAudio } from '../lib/notify-sound.ts';
import { useSocketRoom } from '../hooks/useSocketRoom.ts';
import { FranchiseBadge } from '../components/FranchiseBadge.tsx';
import { RetentionPanel } from '../components/RetentionPanel.tsx';
import { AuctionPanel } from '../components/AuctionPanel.tsx';
import { SquadsPanel } from '../components/SquadsPanel.tsx';
import { TradesPanel } from '../components/TradesPanel.tsx';
import type {
  AuctionSnapshot,
  ChampionshipAwards,
  MatchRow,
  SquadPlayerEntry,
  TeamWithFranchise,
  Tournament,
  TournamentTeam,
} from '../types/app.ts';

interface TournamentDetail {
  tournament: Tournament;
  standings: TeamWithFranchise[];
  teams: TeamWithFranchise[];
  squads: SquadPlayerEntry[];
  matches: MatchRow[];
  auction: AuctionSnapshot | null;
  messages: Array<{ id: number; body: string; createdAt: string; userId: number; displayName: string }>;
  humanCount: number;
  aiCount: number;
  availableHumanSlots: number;
  onlineUserIds: number[];
  myTeam: TournamentTeam | null;
  isCreator: boolean;
}

type HubTab = 'overview' | 'retention' | 'auction' | 'standings' | 'matches' | 'squads' | 'trades' | 'stats' | 'chat';

export function TournamentHubPage({
  tournamentId,
  inviteCodeFromUrl,
  initialTab,
  onNavigate,
}: {
  tournamentId: number;
  inviteCodeFromUrl?: string;
  initialTab?: string;
  onNavigate: (path: string) => void;
}) {
  const { dbUser, openAuthModal } = useAuth();
  const { setAvailableRoom, clearAvailableRoom } = useVoice();
  const [data, setData] = useState<TournamentDetail | null>(null);
  const loadSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);
  const validInitialTab: HubTab =
    initialTab && ['overview', 'retention', 'auction', 'standings', 'matches', 'squads', 'trades', 'stats', 'chat'].includes(initialTab)
      ? (initialTab as HubTab)
      : 'overview';
  const [tab, setTab] = useState<HubTab>(validInitialTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [unlockCode, setUnlockCode] = useState(inviteCodeFromUrl ?? '');
  const [activeCode, setActiveCode] = useState(inviteCodeFromUrl ?? '');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmAdminDeleteOpen, setConfirmAdminDeleteOpen] = useState(false);
  const [winnerGlimpse, setWinnerGlimpse] = useState<ReturnType<typeof getWinnerGlimpseInfo>>(null);
  const [glimpseVideoFailed, setGlimpseVideoFailed] = useState(false);
  const [glimpseVideoMuted, setGlimpseVideoMuted] = useState(false);
  const [showGlimpseModal, setShowGlimpseModal] = useState(false);
  const glimpseAutoShownRef = useRef<string | null>(null);
  const hubVideoRef = useRef<HTMLVideoElement | null>(null);
  const [stats, setStats] = useState<{
    batting: Array<{ playerId: number; playerName: string; franchiseCode: string; matches: number; runs: number; ballsFaced: number; strikeRate: number; fours: number; sixes: number }>;
    bowling: Array<{ playerId: number; playerName: string; franchiseCode: string; matches: number; wickets: number; ballsBowled: number; runsConceded: number; economy: number }>;
    awards?: ChampionshipAwards;
  }>({ batting: [], bowling: [] });

  useEffect(() => {
    if (inviteCodeFromUrl) {
      setActiveCode(inviteCodeFromUrl);
      setUnlockCode(inviteCodeFromUrl);
    }
  }, [inviteCodeFromUrl]);

  const load = useCallback(
    (codeOverride?: string) => {
      const seq = ++loadSeqRef.current;
      const code = (codeOverride ?? activeCode).trim().toUpperCase();
      const qs = code ? `?code=${encodeURIComponent(code)}` : '';
      apiJson<TournamentDetail>(`/api/tournaments/${tournamentId}${qs}`)
        .then((res) => {
          if (seq !== loadSeqRef.current) return;
          setData((prev) => {
            if (
              prev &&
              prev.tournament.id === res.tournament.id &&
              prev.auction &&
              res.auction &&
              res.auction.state.version < prev.auction.state.version
            ) {
              return { ...res, auction: prev.auction };
            }
            return res;
          });
          setError(null);
        })
        .catch((err) => {
          if (seq !== loadSeqRef.current) return;
          setError(err instanceof Error ? err.message : 'Unable to load tournament.');
        })
        .finally(() => {
          if (seq === loadSeqRef.current) setLoading(false);
        });
    },
    [tournamentId, activeCode],
  );

  const scheduleLoad = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      load();
    }, 120);
  }, [load]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    load();
  }, [load, dbUser]);

  // Register persistent tournament-wide voice room whenever user is inside this tournament
  const registeredVoiceRoom = `voice:tournament:${tournamentId}`;
  useEffect(() => {
    if (!dbUser || !data?.tournament) return;
    const myWrapped = data.myTeam ? data.teams.find((t) => t.team.id === data.myTeam!.id) : null;
    setAvailableRoom({
      room: registeredVoiceRoom,
      label: `${data.tournament.name} Voice`,
      tournamentId: data.tournament.id,
      returnPath: `/tournaments/${data.tournament.id}`,
      displayName: myWrapped ? `${dbUser.displayName} (${myWrapped.franchise.code})` : dbUser.displayName,
    });
  }, [dbUser, data?.tournament.id, data?.tournament.name, data?.myTeam?.id, data?.teams, registeredVoiceRoom, setAvailableRoom]);

  useEffect(() => {
    return () => {
      clearAvailableRoom(registeredVoiceRoom);
    };
  }, [clearAvailableRoom, registeredVoiceRoom]);

  useEffect(() => {
    if (
      initialTab &&
      ['overview', 'retention', 'auction', 'standings', 'matches', 'squads', 'trades', 'stats', 'chat'].includes(initialTab)
    ) {
      setTab(initialTab as HubTab);
    }
  }, [initialTab]);

  // Auto-select relevant tab when stage changes on first load
  useEffect(() => {
    if (!data || initialTab) return;
    if (tab === 'overview') {
      if (data.tournament.status === 'retention') setTab('retention');
      else if (data.tournament.status === 'auction') setTab('auction');
    }
  }, [data?.tournament.status, initialTab]);

  useEffect(() => {
    if (tab === 'stats' || data?.tournament.status === 'completed') {
      apiJson<typeof stats>(`/api/tournaments/${tournamentId}/stats`)
        .then((res) => setStats(res))
        .catch(() => {});
    }
    if (data?.tournament.status === 'completed') {
      // Strictly NO automatic audio for Final / completed tournament — Winner Glimpse plays directly
      stopAllAudio();
      void refreshCustomAudioMeta().then(() => {
        const wg = getWinnerGlimpseInfo();
        setWinnerGlimpse(wg);
        const key = `${tournamentId}:${data.tournament.championTeamId ?? ''}`;
        const alreadyShownKey = `powerplay_glimpse_seen_${key}`;
        let alreadySeen = false;
        try {
          alreadySeen = window.sessionStorage.getItem(alreadyShownKey) === '1';
        } catch {
          // ignore
        }
        if (!alreadySeen && glimpseAutoShownRef.current !== key) {
          glimpseAutoShownRef.current = key;
          setGlimpseVideoFailed(false);
          setShowGlimpseModal(true);
        }
      });
    }
  }, [tab, tournamentId, data?.tournament.status, data?.tournament.championTeamId]);

  // Attempt unmuted autoplay for Winner Glimpse video, falling back to muted autoplay so it always starts
  useEffect(() => {
    if (!showGlimpseModal || !winnerGlimpse?.mimeType.startsWith('video/')) return;
    const vid = hubVideoRef.current;
    if (!vid) return;
    stopAllAudio();
    vid.muted = false;
    setGlimpseVideoMuted(false);
    const p = vid.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        vid.muted = true;
        setGlimpseVideoMuted(true);
        vid.play().catch(() => {});
      });
    }
  }, [showGlimpseModal, winnerGlimpse?.url, winnerGlimpse?.mimeType]);

  useSocketRoom(`tournament:${tournamentId}`, dbUser?.id, (msg) => {
    if (msg.type === 'tournament_deleted') {
      onNavigate('/');
      return;
    }
    if (msg.type === 'tournament_update' || msg.type === 'auction_update' || msg.type === 'presence') {
      scheduleLoad();
    } else if (msg.type === 'chat_message' && msg.payload) {
      const incoming = msg.payload as TournamentDetail['messages'][number];
      setData((prev) => {
        if (!prev) return prev;
        if (prev.messages.some((m) => m.id === incoming.id)) return prev;
        return {
          ...prev,
          messages: [...prev.messages, incoming],
        };
      });
    }
  });

  if (loading) {
    return (
      <div className="p-8 bg-[#142038] border border-cyan-500/20 rounded-xl text-sm text-slate-400 flex flex-wrap items-center justify-between gap-2">
        <span>Loading tournament hub...</span>
        <span className="text-xs text-cyan-300/90">
          POWERPLAY · Developed by <strong className="font-semibold text-cyan-200">Pramod Kallihal</strong>
        </span>
      </div>
    );
  }

  if (error || !data) {
    const isPrivateErr = Boolean(error && error.toLowerCase().includes('private'));
    return (
      <div className="p-8 bg-[#142038] border border-cyan-500/20 rounded-xl max-w-lg mx-auto text-center space-y-4">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300/90">
          POWERPLAY · Developed by Pramod Kallihal
        </p>
        <h2 className="text-lg font-bold text-slate-100">Cannot open tournament</h2>
        <p className="text-sm text-red-400">{error ?? 'Tournament not found.'}</p>
        {isPrivateErr && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              let extracted = unlockCode.trim();
              if (extracted.includes('code=')) {
                const match = extracted.match(/[?&]code=([^&#]+)/i);
                if (match?.[1]) extracted = decodeURIComponent(match[1]);
              }
              const clean = extracted.trim().toUpperCase();
              if (!clean) return;
              setActiveCode(clean);
              setLoading(true);
              load(clean);
            }}
            className="flex flex-col sm:flex-row gap-2 pt-2"
          >
            <input
              type="text"
              value={unlockCode}
              onChange={(e) => setUnlockCode(e.target.value)}
              placeholder="Enter invite code (e.g. PP-ABC123)"
              className="flex-1 px-3 py-2 text-sm border border-slate-700 rounded-lg font-mono uppercase focus:outline-none focus:ring-2 focus:ring-cyan-400/35"
            />
            <button type="submit" className="px-4 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg whitespace-nowrap">
              Unlock
            </button>
          </form>
        )}
        <button onClick={() => onNavigate('/explore')} className="px-4 py-2 bg-slate-700/90 text-white text-sm font-semibold rounded-lg">
          Explore Tournaments
        </button>
      </div>
    );
  }

  const { tournament, standings, teams, squads, matches, auction, messages, humanCount, aiCount, availableHumanSlots, myTeam, isCreator } = data;
  const myTeamWrapped = myTeam ? teams.find((t) => t.team.id === myTeam.id) ?? null : null;
  const championTeam = tournament.championTeamId ? teams.find((t) => t.team.id === tournament.championTeamId) : null;

  const shareUrl = `${window.location.origin}/tournaments/${tournament.id}?code=${encodeURIComponent(tournament.inviteCode)}`;
  const waInviteHref = `https://wa.me/?text=${encodeURIComponent(
    `Join my IPL tournament "${tournament.name}" (Season ${tournament.season}, ${tournament.oversPerInnings} overs) on POWERPLAY!\n\nInvite Code: ${tournament.inviteCode}\nJoin here: ${shareUrl}`,
  )}`;

  const copyInvite = () => {
    navigator.clipboard?.writeText(shareUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleJoin = async (franchiseId: number) => {
    if (!dbUser) {
      openAuthModal();
      return;
    }
    setBusy(true);
    setActionMsg(null);
    try {
      await apiJson(`/api/tournaments/${tournament.id}/join`, {
        method: 'POST',
        body: JSON.stringify({ franchiseId, inviteCode: activeCode || inviteCodeFromUrl || tournament.inviteCode }),
      });
      setActionMsg('Franchise claimed successfully.');
      load();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Unable to join.');
    } finally {
      setBusy(false);
    }
  };

  const handleCloseRegistration = async () => {
    setBusy(true);
    setActionMsg(null);
    try {
      await apiJson(`/api/tournaments/${tournament.id}/close-registration`, { method: 'POST' });
      load();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Failed to close registration.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmAllocation = async () => {
    setBusy(true);
    setActionMsg(null);
    try {
      const res = await apiJson<{ status: string }>(`/api/tournaments/${tournament.id}/confirm-allocation`, {
        method: 'POST',
      });
      if (res.status === 'retention') setTab('retention');
      else if (res.status === 'auction') setTab('auction');
      else setTab('matches');
      load();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Failed to confirm allocation.');
    } finally {
      setBusy(false);
    }
  };

  const handleInviteEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    try {
      await apiJson(`/api/tournaments/${tournament.id}/invite`, {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail.trim() }),
      });
      setInviteEmail('');
      setActionMsg('Invitation sent.');
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Invite failed.');
    }
  };

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    try {
      await apiJson(`/api/tournaments/${tournament.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: chatInput.trim() }),
      });
      setChatInput('');
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Unable to send message.');
    }
  };

  const toggleAiTakeover = async () => {
    if (!myTeam) return;
    await apiJson(`/api/tournaments/${tournament.id}/ai-takeover`, {
      method: 'POST',
      body: JSON.stringify({ enabled: !myTeam.aiTakeoverActive }),
    });
    load();
  };

  const simAiMatch = async (matchId: number) => {
    setBusy(true);
    try {
      await apiJson(`/api/matches/${matchId}/sim-ai`, { method: 'POST' });
      load();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Unable to simulate match.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestDelete = async () => {
    setBusy(true);
    setActionMsg(null);
    try {
      const res = await apiJson<{ deleted: boolean; pending?: boolean }>(`/api/tournaments/${tournament.id}/delete-request`, {
        method: 'POST',
      });
      setConfirmDeleteOpen(false);
      if (res.deleted) {
        onNavigate('/');
        return;
      }
      setActionMsg('Deletion request sent. Waiting for all participating franchise owners to approve.');
      load();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Unable to request tournament deletion.');
    } finally {
      setBusy(false);
    }
  };

  const handleRespondDelete = async (approve: boolean) => {
    setBusy(true);
    setActionMsg(null);
    try {
      const res = await apiJson<{ deleted: boolean; declined?: boolean }>(`/api/tournaments/${tournament.id}/delete-respond`, {
        method: 'POST',
        body: JSON.stringify({ approve }),
      });
      if (res.deleted) {
        onNavigate('/');
        return;
      }
      setActionMsg(approve ? 'Your deletion approval has been recorded.' : 'Deletion request declined and cleared.');
      load();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Unable to submit your vote.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdminDeleteTournament = async () => {
    setBusy(true);
    setActionMsg(null);
    try {
      await apiJson(`/api/admin/tournaments/${tournament.id}`, { method: 'DELETE' });
      setConfirmAdminDeleteOpen(false);
      onNavigate('/');
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Unable to delete tournament.');
    } finally {
      setBusy(false);
    }
  };

  const teamMap = new Map(teams.map((t) => [t.team.id, t]));

  const tabs: Array<{ id: HubTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    ...(tournament.status === 'retention' ? [{ id: 'retention' as HubTab, label: 'Retention' }] : []),
    ...(tournament.status === 'auction' ? [{ id: 'auction' as HubTab, label: 'Mega Auction' }] : []),
    { id: 'standings', label: 'Points Table' },
    { id: 'matches', label: `Matches (${matches.length})` },
    { id: 'squads', label: 'Squads' },
    ...(['league', 'playoffs', 'completed'].includes(tournament.status)
      ? [{ id: 'trades' as HubTab, label: 'Trades' }]
      : []),
    { id: 'stats', label: 'Stats' },
    { id: 'chat', label: 'Chat' },
  ];

  return (
    <div className="space-y-6">
      {/* Tournament Header */}
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="font-semibold text-emerald-400">{formatStage(tournament.status)}</span>
              <span aria-hidden="true">·</span>
              <span>Season {tournament.season}</span>
              <span aria-hidden="true">·</span>
              <span>{tournament.visibility === 'private' ? 'Private' : 'Public'}</span>
              <span aria-hidden="true">·</span>
              <span>{tournament.oversPerInnings} overs</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{humanCount}/10 Human · {aiCount} AI</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-100 mt-1">{tournament.name}</h1>
            {tournament.description && <p className="text-sm text-slate-400 mt-1">{tournament.description}</p>}
            <p className="text-[11px] text-cyan-300/90 mt-1.5">
              Developed by <strong className="font-semibold text-cyan-100">Pramod Kallihal</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
            <button
              onClick={copyInvite}
              className="inline-flex items-center justify-center gap-2 px-3 min-h-[38px] border border-slate-700 hover:bg-slate-800/80 rounded-lg text-xs font-semibold text-slate-200 whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Link Copied' : `Invite: ${tournament.inviteCode}`}
            </button>
            <a
              href={waInviteHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] bg-[#25D366] hover:bg-[#1ebe5b] rounded-lg text-xs font-bold text-slate-950 whitespace-nowrap transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp
            </a>
            {myTeam && (
              <button
                onClick={toggleAiTakeover}
                className={`px-3 min-h-[38px] rounded-lg text-xs font-semibold border whitespace-nowrap ${
                  myTeam.aiTakeoverActive
                    ? 'bg-amber-500/12 border-amber-500/45 text-amber-300'
                    : 'bg-[#142038] border-slate-700 text-slate-300 hover:bg-slate-800/80'
                }`}
              >
                {myTeam.aiTakeoverActive ? 'AI Managing (Resume)' : 'Enable AI Takeover'}
              </button>
            )}
            {dbUser?.role === 'admin' ? (
              !confirmAdminDeleteOpen ? (
                <button
                  onClick={() => setConfirmAdminDeleteOpen(true)}
                  className="px-3 min-h-[38px] rounded-lg text-xs font-semibold border border-red-500/45 bg-red-500/10 text-red-300 hover:bg-red-500/20 whitespace-nowrap"
                >
                  Admin Delete
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    disabled={busy}
                    onClick={handleAdminDeleteTournament}
                    className="px-3 min-h-[38px] rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 text-white whitespace-nowrap disabled:opacity-40"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAdminDeleteOpen(false)}
                    className="px-3 min-h-[38px] rounded-lg text-xs font-medium border border-slate-700 text-slate-300 hover:bg-slate-800/80 whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              )
            ) : isCreator && !tournament.deleteRequest && (
              !confirmDeleteOpen ? (
                <button
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="px-3 min-h-[38px] rounded-lg text-xs font-semibold border border-red-500/35 text-red-400 hover:bg-red-500/15 whitespace-nowrap"
                >
                  Delete Tournament
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    disabled={busy}
                    onClick={handleRequestDelete}
                    className="px-3 min-h-[38px] rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 text-white whitespace-nowrap disabled:opacity-40"
                  >
                    {humanCount <= 1 ? 'Confirm Delete' : 'Send Delete Vote'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(false)}
                    className="px-3 min-h-[38px] rounded-lg text-xs font-medium border border-slate-700 text-slate-300 hover:bg-slate-800/80 whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              )
            )}
          </div>
        </div>

        {/* Mutual-Consent Delete Request Banner */}
        {tournament.deleteRequest && (() => {
          const req = tournament.deleteRequest;
          const requiredIds = Array.from(
            new Set([
              tournament.creatorId,
              ...teams
                .filter((tm) => !tm.team.isAi && tm.team.ownerUserId !== null)
                .map((tm) => tm.team.ownerUserId!),
            ]),
          );
          const approvedCount = requiredIds.filter((uid) => req.approvedUserIds.includes(uid)).length;
          const isParticipant = Boolean(dbUser && requiredIds.includes(dbUser.id));
          const hasApproved = Boolean(dbUser && req.approvedUserIds.includes(dbUser.id));
          return (
            <div className="p-4 rounded-lg bg-red-500/12 border border-red-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-red-300">
                  Tournament Deletion Requested by {req.requestedByName}
                </p>
                <p className="text-xs text-red-400 tabular-nums">
                  {approvedCount}/{requiredIds.length} franchise owners approved. All participating owners must accept before this tournament is deleted.
                </p>
              </div>
              {isParticipant && (
                <div className="flex items-center gap-2 shrink-0">
                  {!hasApproved ? (
                    <button
                      disabled={busy}
                      onClick={() => handleRespondDelete(true)}
                      className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
                    >
                      Approve Delete
                    </button>
                  ) : (
                    <span className="text-xs font-semibold text-red-400">Approved</span>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => handleRespondDelete(false)}
                    className="px-3.5 py-1.5 bg-[#142038] border border-red-500/45 hover:bg-red-500/25 text-red-300 text-xs font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
                  >
                    Decline
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {/* Champion Banner */}
        {championTeam && (() => {
          const otherTeams = standings.filter((t) => t.team.id !== championTeam.team.id);
          const orderedFinalTeams = [championTeam, ...otherTeams];
          return (
            <div className="p-5 rounded-xl bg-[#111C33] border border-amber-400/35 text-white space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <Trophy className="w-8 h-8 text-amber-400 shrink-0" />
                  <div>
                    <p className="text-xs text-amber-300 uppercase tracking-wider font-semibold">
                      Tournament Champion {myTeam?.id === championTeam.team.id ? '· That’s You!' : ''}
                    </p>
                    <p className="text-xl sm:text-2xl font-extrabold">
                      {championTeam.franchise.name} — Season {tournament.season} Champions!
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      stopAllAudio();
                      setGlimpseVideoFailed(false);
                      setShowGlimpseModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Watch Winner Glimpse
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('stats')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-500/20 border border-cyan-400/40 hover:bg-cyan-500/30 text-cyan-100 text-xs font-semibold"
                  >
                    Stats &amp; MVP
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('standings')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 border border-white/20 hover:bg-white/20 text-slate-100 text-xs font-semibold"
                  >
                    Points Table
                  </button>
                  <FranchiseBadge
                    code={championTeam.franchise.code}
                    primaryColor={championTeam.franchise.primaryColor}
                    textColor={championTeam.franchise.textColor}
                    size="md"
                  />
                </div>
              </div>

              {winnerGlimpse && (
                <div
                  onClick={() => {
                    stopAllAudio();
                    setGlimpseVideoFailed(false);
                    setShowGlimpseModal(true);
                  }}
                  className="rounded-xl overflow-hidden border border-amber-400/40 bg-black/50 max-h-64 cursor-pointer relative group"
                >
                  {winnerGlimpse.mimeType.startsWith('video/') ? (
                    glimpseVideoFailed ? (
                      <div className="p-6 text-center bg-gradient-to-br from-amber-500/15 to-emerald-500/10 space-y-2">
                        <Sparkles className="w-7 h-7 text-amber-300 mx-auto" />
                        <p className="text-sm font-bold text-amber-100">
                          {championTeam.franchise.name} — Season {tournament.season} Champions!
                        </p>
                        <p className="text-xs text-slate-300">
                          This browser could not preview the uploaded video codec. View Stats, Points Table, and Player of the Tournament below.
                        </p>
                      </div>
                    ) : (
                      <video
                        src={winnerGlimpse.url}
                        autoPlay
                        muted
                        loop
                        playsInline
                        preload="metadata"
                        onError={() => setGlimpseVideoFailed(true)}
                        className="w-full max-h-64 object-cover"
                      />
                    )
                  ) : (
                    <img
                      src={winnerGlimpse.url}
                      alt={`${championTeam.franchise.name} Champion Glimpse`}
                      className="w-full max-h-64 object-cover"
                    />
                  )}
                </div>
              )}

              {/* All Participating Teams shown after Champion with Champion Name in Title */}
              <div className="pt-4 border-t border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-bold text-amber-200 uppercase tracking-wide">
                    All Teams in Tournament · After Champions {championTeam.franchise.name}
                  </h3>
                  <span className="text-[11px] font-mono text-slate-400">
                    {orderedFinalTeams.length} Teams
                  </span>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {orderedFinalTeams.map((tm, idx) => {
                    const isChamp = tm.team.id === championTeam.team.id;
                    return (
                      <div
                        key={tm.team.id}
                        className={`p-3 rounded-xl border flex flex-col gap-2 ${
                          isChamp
                            ? 'bg-amber-500/15 border-amber-400/50'
                            : 'bg-white/5 border-white/10'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[11px] font-mono font-bold ${
                              isChamp ? 'text-amber-300' : 'text-slate-400'
                            }`}
                          >
                            {isChamp ? 'CHAMPION #1' : `#${idx + 1}`}
                          </span>
                          <FranchiseBadge
                            code={tm.franchise.code}
                            primaryColor={tm.franchise.primaryColor}
                            textColor={tm.franchise.textColor}
                            size="sm"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">{tm.franchise.name}</p>
                          <p className="text-[11px] text-slate-300 truncate">
                            {tm.team.isAi ? 'AI Manager' : tm.owner ? `@${tm.owner.username}` : 'Owner'}
                          </p>
                        </div>
                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-300 pt-1 border-t border-white/10">
                          <span>{tm.team.won}W–{tm.team.lost}L</span>
                          <span className={isChamp ? 'text-amber-200 font-bold' : 'text-cyan-200 font-semibold'}>
                            {tm.team.points} pts · {formatNrr(tm.team.nrr)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {showGlimpseModal && (() => {
                const dismissGlimpse = (nextTab?: HubTab) => {
                  const key = `${tournamentId}:${tournament.championTeamId ?? ''}`;
                  try {
                    window.sessionStorage.setItem(`powerplay_glimpse_seen_${key}`, '1');
                  } catch {
                    // ignore
                  }
                  setShowGlimpseModal(false);
                  if (nextTab) setTab(nextTab);
                };
                return (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm overflow-y-auto"
                  onClick={() => dismissGlimpse()}
                >
                  <div
                    className="relative w-full max-w-3xl rounded-2xl border border-amber-400/50 bg-[#0D1628] shadow-2xl overflow-hidden my-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => dismissGlimpse()}
                      className="absolute top-3 right-3 z-10 p-2 rounded-full bg-black/60 hover:bg-black/80 text-white"
                      aria-label="Exit winner glimpse"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    <div className="p-5 sm:p-6 bg-gradient-to-br from-amber-500/20 via-[#0D1628] to-emerald-500/15 text-center space-y-4 max-h-[88vh] overflow-y-auto">
                      <div className="flex flex-col items-center gap-2">
                        <Trophy className="w-10 h-10 text-amber-300" />
                        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300">
                          {tournament.name} · Champions
                        </p>
                        <h2 className="text-2xl sm:text-3xl font-extrabold text-white">
                          {championTeam.franchise.name}
                        </h2>
                        <p className="text-xs text-slate-300">
                          {myTeam?.id === championTeam.team.id
                            ? `Congratulations ${championTeam.franchise.name}! Enjoy your winning glimpse.`
                            : `Season ${tournament.season} Trophy Winner`}
                        </p>
                      </div>

                      {winnerGlimpse && !(winnerGlimpse.mimeType.startsWith('video/') && glimpseVideoFailed) ? (
                        <div className="relative rounded-xl overflow-hidden border border-amber-400/45 bg-black/70">
                          {winnerGlimpse.mimeType.startsWith('video/') ? (
                            <>
                              <video
                                ref={hubVideoRef}
                                src={winnerGlimpse.url}
                                autoPlay
                                controls
                                loop
                                playsInline
                                muted={glimpseVideoMuted}
                                onError={() => setGlimpseVideoFailed(true)}
                                className="w-full max-h-[45vh] object-contain bg-black"
                              />
                              {glimpseVideoMuted && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const vid = hubVideoRef.current;
                                    if (vid) {
                                      vid.muted = false;
                                      setGlimpseVideoMuted(false);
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
                              alt={`${championTeam.franchise.name} Victory Glimpse`}
                              className="w-full max-h-[45vh] object-contain bg-black"
                            />
                          )}
                        </div>
                      ) : (
                        <div className="py-8 px-6 rounded-xl border border-amber-400/35 bg-amber-500/10 space-y-2">
                          <Sparkles className="w-8 h-8 text-amber-300 mx-auto" />
                          <p className="text-lg font-bold text-amber-100">
                            {championTeam.franchise.name} lifted the trophy!
                          </p>
                          <p className="text-xs text-slate-300">
                            {glimpseVideoFailed
                              ? 'This browser could not decode the uploaded video format.'
                              : 'Exit below to view tournament stats, points table, and Player of the Tournament.'}
                          </p>
                        </div>
                      )}

                      {stats.awards?.playerOfTheTournament && (
                        <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-400/45 flex flex-wrap items-center justify-between gap-2 text-left">
                          <div className="flex items-center gap-2.5">
                            <Award className="w-5 h-5 text-amber-300 shrink-0" />
                            <div>
                              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                                Player of the Tournament
                              </p>
                              <p className="text-sm font-extrabold text-white">
                                {stats.awards.playerOfTheTournament.playerName}{' '}
                                <span className="text-xs font-mono font-normal text-amber-200">
                                  ({stats.awards.playerOfTheTournament.franchiseCode})
                                </span>
                              </p>
                            </div>
                          </div>
                          <p className="text-[11px] font-mono text-slate-200 tabular-nums">
                            {stats.awards.playerOfTheTournament.runs} runs · {stats.awards.playerOfTheTournament.wickets} wkts · {stats.awards.playerOfTheTournament.mvpPoints} MVP pts
                          </p>
                        </div>
                      )}

                      {/* All Tournament Teams Shown After Champion */}
                      <div className="text-left space-y-2 pt-2 border-t border-white/10">
                        <p className="text-xs font-bold uppercase tracking-wide text-amber-200">
                          Final Teams Standings · After {championTeam.franchise.name}
                        </p>
                        <div className="grid sm:grid-cols-2 gap-2">
                          {orderedFinalTeams.map((tm, idx) => (
                            <div
                              key={`modal-${tm.team.id}`}
                              className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-xs ${
                                tm.team.id === championTeam.team.id
                                  ? 'bg-amber-500/15 border-amber-400/45'
                                  : 'bg-white/5 border-white/10'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-mono font-bold text-amber-300 w-5 shrink-0">
                                  #{idx + 1}
                                </span>
                                <FranchiseBadge
                                  code={tm.franchise.code}
                                  primaryColor={tm.franchise.primaryColor}
                                  textColor={tm.franchise.textColor}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <p className="font-semibold text-white truncate">{tm.franchise.name}</p>
                                  <p className="text-[10px] text-slate-300 truncate">
                                    {tm.team.isAi ? 'AI' : tm.owner ? `@${tm.owner.username}` : 'Owner'}
                                  </p>
                                </div>
                              </div>
                              <span className="font-mono text-[11px] text-cyan-200 shrink-0 tabular-nums">
                                {tm.team.won}W–{tm.team.lost}L · {tm.team.points} pts
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap justify-center gap-2.5 pt-2">
                        <button
                          type="button"
                          onClick={() => dismissGlimpse('stats')}
                          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-bold"
                        >
                          Stats &amp; Player of Tournament
                        </button>
                        <button
                          type="button"
                          onClick={() => dismissGlimpse('standings')}
                          className="px-4 py-2.5 rounded-xl bg-cyan-500/20 border border-cyan-400/45 hover:bg-cyan-500/30 text-cyan-100 text-xs sm:text-sm font-semibold"
                        >
                          Points Table
                        </button>
                        <button
                          type="button"
                          onClick={() => dismissGlimpse()}
                          className="px-5 py-2.5 rounded-xl border border-slate-600 hover:bg-slate-800 text-slate-200 text-xs sm:text-sm font-semibold"
                        >
                          Exit View
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                );
              })()}

            {stats.awards && (
              <div className="pt-4 border-t border-white/10 space-y-3">
                {stats.awards.playerOfTheTournament && (
                  <div className="p-4 rounded-xl bg-gradient-to-r from-amber-500/20 via-amber-400/10 to-emerald-500/15 border border-amber-400/45 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Award className="w-7 h-7 text-amber-300 shrink-0" />
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                          Player of the Tournament (MVP)
                        </p>
                        <p className="text-base sm:text-lg font-extrabold text-white">
                          {stats.awards.playerOfTheTournament.playerName}{' '}
                          <span className="text-xs font-mono font-normal text-amber-200">
                            · {stats.awards.playerOfTheTournament.franchiseCode}
                          </span>
                        </p>
                      </div>
                    </div>
                    <p className="text-xs font-mono tabular-nums text-amber-100">
                      {stats.awards.playerOfTheTournament.runs} runs · {stats.awards.playerOfTheTournament.wickets} wkts · {stats.awards.playerOfTheTournament.mvpPoints} MVP pts
                    </p>
                  </div>
                )}
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-white/5 border border-orange-400/30">
                  <p className="text-orange-300 font-semibold uppercase tracking-wide text-[10px]">Orange Cap</p>
                  <p className="font-bold text-sm mt-1 truncate">{stats.awards.orangeCap?.playerName ?? '—'}</p>
                  <p className="text-slate-300 font-mono tabular-nums mt-0.5">
                    {stats.awards.orangeCap
                      ? `${stats.awards.orangeCap.franchiseCode} · ${stats.awards.orangeCap.runs} runs`
                      : 'No data'}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-white/5 border border-purple-400/30">
                  <p className="text-purple-300 font-semibold uppercase tracking-wide text-[10px]">Purple Cap</p>
                  <p className="font-bold text-sm mt-1 truncate">{stats.awards.purpleCap?.playerName ?? '—'}</p>
                  <p className="text-slate-300 font-mono tabular-nums mt-0.5">
                    {stats.awards.purpleCap
                      ? `${stats.awards.purpleCap.franchiseCode} · ${stats.awards.purpleCap.wickets} wkts`
                      : 'No data'}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-white/5 border border-emerald-400/30">
                  <p className="text-emerald-300 font-semibold uppercase tracking-wide text-[10px]">Best Strike Rate</p>
                  <p className="font-bold text-sm mt-1 truncate">{stats.awards.bestStrikeRate?.playerName ?? '—'}</p>
                  <p className="text-slate-300 font-mono tabular-nums mt-0.5">
                    {stats.awards.bestStrikeRate
                      ? `${stats.awards.bestStrikeRate.franchiseCode} · SR ${stats.awards.bestStrikeRate.strikeRate}`
                      : 'No data'}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-white/5 border border-sky-400/30">
                  <p className="text-sky-300 font-semibold uppercase tracking-wide text-[10px]">Best Economy</p>
                  <p className="font-bold text-sm mt-1 truncate">{stats.awards.bestEconomy?.playerName ?? '—'}</p>
                  <p className="text-slate-300 font-mono tabular-nums mt-0.5">
                    {stats.awards.bestEconomy
                      ? `${stats.awards.bestEconomy.franchiseCode} · Econ ${stats.awards.bestEconomy.economy}`
                      : 'No data'}
                  </p>
                </div>
                </div>
              </div>
            )}
            </div>
          );
        })()}

        {/* Progression Action Strip for Creator */}
        {isCreator && tournament.status === 'registration' && (
          <div className="pt-4 border-t border-cyan-500/20 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              {tournament.aiFillEmptyTeams === false
                ? humanCount < 2
                  ? 'Human-Only mode: at least 2 human owners must claim a franchise before closing registration. Unclaimed teams will be excluded (no AI teams).'
                  : `${humanCount} human team(s) claimed. Closing registration starts the tournament with ONLY these human teams — no AI teams will be added.`
                : availableHumanSlots > 0
                  ? `Up to ${availableHumanSlots} more human friend(s) can join. Close registration whenever ready to lock remaining teams as AI.`
                  : 'All ten franchises are claimed by human owners. Close registration to begin the tournament.'}
            </p>
            <button
              disabled={busy || (tournament.aiFillEmptyTeams === false && humanCount < 2)}
              onClick={handleCloseRegistration}
              className="px-4 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-xs font-semibold rounded-lg whitespace-nowrap disabled:opacity-40"
            >
              {tournament.aiFillEmptyTeams === false
                ? 'Close Registration (Human-Only)'
                : 'Close Registration & Allocate AI'}
            </button>
          </div>
        )}

        {isCreator && tournament.status === 'review' && (
          <div className="pt-4 border-t border-cyan-500/20 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              {tournament.aiFillEmptyTeams === false
                ? `Review the ${humanCount} human-owned team(s) below (no AI teams). Confirm to begin `
                : 'Review the final ten-franchise human & AI allocation below. Confirm to begin '}
              {tournament.squadMode === 'official_squads'
                ? 'the league stage with official season squads.'
                : tournament.retentionEnabled
                  ? 'the retention stage before the Mega Auction.'
                  : 'the randomized Mega Auction.'}
            </p>
            <button
              disabled={busy}
              onClick={handleConfirmAllocation}
              className="px-4 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              Confirm Allocation & Continue
            </button>
          </div>
        )}

        {actionMsg && (
          <p className="text-xs font-medium text-emerald-400 pt-2">{actionMsg}</p>
        )}

        {/* Hub Navigation Tabs (smooth Android horizontal swipe) */}
        <div className="pt-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-t border-cyan-500/20">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2.5 sm:py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                tab === t.id
                  ? 'bg-cyan-500/25 border border-cyan-400/45 text-cyan-100'
                  : 'text-slate-400 border border-transparent hover:bg-slate-700/60 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB: OVERVIEW (10 Franchise Allocation & Join) */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {!myTeam && tournament.status === 'registration' && (
            <div className="bg-gradient-to-r from-cyan-500/15 via-[#142038] to-emerald-500/15 border border-cyan-400/35 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                  Welcome to {tournament.name}
                </p>
                <p className="text-sm text-slate-200 mt-0.5">
                  Claim an available franchise below to join this season.
                </p>
              </div>
              <div className="px-3 py-1.5 rounded-lg bg-[#0F192D]/85 border border-cyan-400/30 text-xs text-slate-300">
                App Developer: <strong className="text-cyan-100 font-bold">Pramod Kallihal</strong>
              </div>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {teams.map(({ team, franchise, owner }) => {
              const isMine = myTeam?.id === team.id;
              const isClaimedByHuman = !team.isAi && team.ownerUserId !== null;
              const canClaim = !myTeam && !isClaimedByHuman && tournament.status === 'registration' && availableHumanSlots > 0;
              return (
                <div
                  key={team.id}
                  className={`bg-[#142038] border rounded-xl p-4 flex flex-col justify-between gap-3 ${
                    isMine ? 'border-[#0D6E4F] ring-1 ring-[#0D6E4F]/30' : 'border-cyan-500/20'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <FranchiseBadge
                      code={franchise.code}
                      primaryColor={franchise.primaryColor}
                      textColor={franchise.textColor}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-100 truncate">{franchise.shortName}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {isClaimedByHuman
                          ? owner?.displayName ?? 'Human'
                          : tournament.aiFillEmptyTeams === false
                            ? 'Open (Excluded if Unclaimed)'
                            : 'AI Franchise'}
                      </p>
                    </div>
                  </div>
                  {isMine ? (
                    <span className="text-xs font-semibold text-emerald-400">Your Franchise</span>
                  ) : canClaim ? (
                    <button
                      disabled={busy}
                      onClick={() => handleJoin(franchise.id)}
                      className="w-full py-1.5 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-xs font-semibold rounded-lg transition-colors"
                    >
                      Claim Franchise
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      {isClaimedByHuman
                        ? 'Owned'
                        : tournament.status === 'registration'
                          ? tournament.aiFillEmptyTeams === false
                            ? 'Needs Human Owner'
                            : 'Available for AI'
                          : 'AI Controlled'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {isCreator && tournament.status === 'registration' && (
            <form onSubmit={handleInviteEmail} className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1">
                <p className="text-sm font-semibold text-slate-100">Invite a friend by email</p>
                <p className="text-xs text-slate-400">They can accept from their Dashboard or open the shared invite link.</p>
              </div>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="friend@example.com"
                className="px-3 py-2 text-sm border border-slate-700 rounded-lg sm:w-64"
              />
              <button type="submit" className="px-4 py-2 bg-slate-700/90 text-white text-xs font-semibold rounded-lg whitespace-nowrap">
                Send Invite
              </button>
              <a
                href={waInviteHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#25D366] hover:bg-[#1ebe5b] text-slate-950 text-xs font-bold rounded-lg whitespace-nowrap transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Share via WhatsApp
              </a>
            </form>
          )}
        </div>
      )}

      {/* TAB: RETENTION */}
      {tab === 'retention' && <RetentionPanel tournamentId={tournament.id} onUpdated={load} />}

      {/* TAB: AUCTION */}
      {tab === 'auction' && (
        <AuctionPanel
          tournament={tournament}
          teams={teams}
          squads={squads}
          myTeam={myTeamWrapped}
          isCreator={isCreator}
          initialSnapshot={auction}
          onUpdated={load}
        />
      )}

      {/* TAB: STANDINGS */}
      {tab === 'standings' && (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-cyan-500/20 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-100">Points Table</h2>
            <span className="text-xs text-slate-400">Top 4 qualify for IPL Playoffs</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs font-semibold text-slate-400 text-left">
                <tr>
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-3">Franchise</th>
                  <th className="py-3 px-3 text-right">P</th>
                  <th className="py-3 px-3 text-right">W</th>
                  <th className="py-3 px-3 text-right">L</th>
                  <th className="py-3 px-3 text-right">NRR</th>
                  <th className="py-3 px-4 text-right">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {standings.map(({ team, franchise, owner }, idx) => (
                  <tr key={team.id} className={idx < 4 ? 'bg-emerald-500/10' : ''}>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-400">{idx + 1}</td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2.5">
                        <FranchiseBadge code={franchise.code} primaryColor={franchise.primaryColor} textColor={franchise.textColor} size="sm" />
                        <div>
                          <p className="font-semibold text-slate-100">{franchise.name}</p>
                          <p className="text-[11px] text-slate-400">{team.isAi ? 'AI' : owner?.displayName ?? 'Human'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{team.played}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{team.won}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{team.lost}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatNrr(team.nrr)}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-100">{team.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: MATCHES */}
      {tab === 'matches' && (
        <div className="space-y-3">
          {tournament.status === 'league' &&
            !matches.some((m) => m.stage !== 'league' && (m.status === 'toss' || m.status === 'in_progress' || m.status === 'completed')) && (
              <div
                className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                  tournament.tradeWindowClosedByHost
                    ? 'bg-[#0F192D]/85 border-cyan-500/20 text-slate-300'
                    : 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
                }`}
              >
                <span>
                  {tournament.tradeWindowClosedByHost
                    ? 'Trade Window was closed by the creator. It can be reopened anytime before playoffs begin.'
                    : 'Trade Window is open — creator can close it anytime before playoffs, and it closes automatically once playoffs begin.'}
                </span>
                <button
                  type="button"
                  onClick={() => setTab('trades')}
                  className="px-3 py-1.5 rounded-lg bg-[#142038] border border-emerald-400/45 hover:bg-emerald-500/20 font-semibold whitespace-nowrap text-emerald-100"
                >
                  Open Trades {isCreator ? '/ Manage Window' : ''}
                </button>
              </div>
            )}
          {matches.length === 0 ? (
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-8 text-center text-sm text-slate-400">
              Fixtures will be generated automatically once squads are finalized.
            </div>
          ) : (
            matches.map((m) => {
              const home = m.homeTeamId ? teamMap.get(m.homeTeamId) : null;
              const away = m.awayTeamId ? teamMap.get(m.awayTeamId) : null;
              const homeIsAi = Boolean(home && (home.team.isAi || home.team.aiTakeoverActive));
              const awayIsAi = Boolean(away && (away.team.isAi || away.team.aiTakeoverActive));
              const isAiVsAi = Boolean(home && away && homeIsAi && awayIsAi);
              const isHumanVsAi = Boolean(home && away && homeIsAi !== awayIsAi);
              const isMine = Boolean(myTeam && (m.homeTeamId === myTeam.id || m.awayTeamId === myTeam.id));
              const canQuickSim = m.status !== 'completed' && Boolean(dbUser) && ((isAiVsAi && isCreator) || (isHumanVsAi && isMine));

              return (
                <div
                  key={m.id}
                  className={`bg-[#142038] border rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                    m.stage !== 'league' ? 'border-amber-500/45' : 'border-cyan-500/20'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono font-semibold text-slate-200">Match {m.matchNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span className={m.stage !== 'league' ? 'font-semibold text-amber-400' : ''}>{formatStage(m.stage)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-xs">{m.venue}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-base font-bold text-slate-100">
                      <span>{home?.franchise.shortName ?? 'TBD'} {m.homeScoreText ? <span className="font-mono font-normal text-sm text-slate-400">{m.homeScoreText}</span> : ''}</span>
                      <span className="text-xs font-normal text-slate-400">vs</span>
                      <span>{away?.franchise.shortName ?? 'TBD'} {m.awayScoreText ? <span className="font-mono font-normal text-sm text-slate-400">{m.awayScoreText}</span> : ''}</span>
                    </div>
                    {m.resultSummary && <p className="text-xs font-medium text-emerald-400">{m.resultSummary}</p>}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {canQuickSim && (
                      <button
                        disabled={busy}
                        onClick={() => simAiMatch(m.id)}
                        className="px-3 py-2 border border-slate-700 hover:bg-slate-800/80 text-xs font-semibold text-slate-300 rounded-lg whitespace-nowrap"
                      >
                        Quick Sim AI
                      </button>
                    )}
                    <button
                      onClick={() => onNavigate(`/matches/${m.id}`)}
                      className={`px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap ${
                        m.status === 'completed'
                          ? 'border border-slate-700 text-slate-200 hover:bg-slate-800/80'
                          : isMine
                            ? 'bg-[#0D6E4F] hover:bg-[#09573E] text-white'
                            : 'bg-slate-700/90 hover:bg-slate-600 text-white'
                      }`}
                    >
                      {m.status === 'completed'
                        ? 'Scorecard'
                        : m.status === 'in_progress'
                          ? 'Enter Live Match'
                          : isMine
                            ? 'Match Lobby'
                            : 'Open Match'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB: SQUADS */}
      {tab === 'squads' && <SquadsPanel teams={teams} squads={squads} defaultTeamId={myTeam?.id} />}

      {/* TAB: TRADES */}
      {tab === 'trades' && (
        <TradesPanel
          tournament={tournament}
          teams={teams}
          squads={squads}
          myTeam={myTeam}
          isHost={isCreator}
          onUpdated={load}
        />
      )}

      {/* TAB: STATS */}
      {tab === 'stats' && (
        <div className="space-y-6">
          {stats.awards && (
            <div className="space-y-4">
              {stats.awards.playerOfTheTournament && (
                <div className="bg-gradient-to-r from-amber-500/20 via-[#142038] to-emerald-500/15 border border-amber-400/45 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-11 h-11 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
                      <Award className="w-6 h-6 text-amber-300" />
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                        {tournament.status === 'completed' ? 'Player of the Tournament (MVP)' : 'MVP Race Leader'}
                      </p>
                      <p className="text-xl font-extrabold text-white mt-0.5">
                        {stats.awards.playerOfTheTournament.playerName}{' '}
                        <span className="text-sm font-mono font-normal text-amber-200">
                          {stats.awards.playerOfTheTournament.franchiseCode}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-200">
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase">Runs</p>
                      <p className="text-sm font-bold text-white">{stats.awards.playerOfTheTournament.runs}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase">Wkts</p>
                      <p className="text-sm font-bold text-white">{stats.awards.playerOfTheTournament.wickets}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase">Matches</p>
                      <p className="text-sm font-bold text-white">{stats.awards.playerOfTheTournament.matches}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-amber-300 uppercase">MVP Pts</p>
                      <p className="text-sm font-extrabold text-amber-300">{stats.awards.playerOfTheTournament.mvpPoints}</p>
                    </div>
                  </div>
                </div>
              )}
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[#142038] border border-orange-500/35 rounded-xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-orange-300">
                  {tournament.status === 'completed' ? 'Orange Cap Winner' : 'Orange Cap Leader'}
                </p>
                <p className="text-base font-bold text-slate-100 mt-1 truncate">
                  {stats.awards.orangeCap?.playerName ?? '—'}
                </p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  {stats.awards.orangeCap
                    ? `${stats.awards.orangeCap.franchiseCode} · ${stats.awards.orangeCap.runs} runs (${stats.awards.orangeCap.matches}m)`
                    : 'Awaiting stats'}
                </p>
              </div>
              <div className="bg-[#142038] border border-purple-500/35 rounded-xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-purple-300">
                  {tournament.status === 'completed' ? 'Purple Cap Winner' : 'Purple Cap Leader'}
                </p>
                <p className="text-base font-bold text-slate-100 mt-1 truncate">
                  {stats.awards.purpleCap?.playerName ?? '—'}
                </p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  {stats.awards.purpleCap
                    ? `${stats.awards.purpleCap.franchiseCode} · ${stats.awards.purpleCap.wickets} wkts (${stats.awards.purpleCap.matches}m)`
                    : 'Awaiting stats'}
                </p>
              </div>
              <div className="bg-[#142038] border border-emerald-500/35 rounded-xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-400">
                  Best Strike Rate
                </p>
                <p className="text-base font-bold text-slate-100 mt-1 truncate">
                  {stats.awards.bestStrikeRate?.playerName ?? '—'}
                </p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  {stats.awards.bestStrikeRate
                    ? `${stats.awards.bestStrikeRate.franchiseCode} · SR ${stats.awards.bestStrikeRate.strikeRate}`
                    : 'Awaiting stats'}
                </p>
              </div>
              <div className="bg-[#142038] border border-sky-500/35 rounded-xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-300">
                  Best Economy
                </p>
                <p className="text-base font-bold text-slate-100 mt-1 truncate">
                  {stats.awards.bestEconomy?.playerName ?? '—'}
                </p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  {stats.awards.bestEconomy
                    ? `${stats.awards.bestEconomy.franchiseCode} · Econ ${stats.awards.bestEconomy.economy}`
                    : 'Awaiting stats'}
                </p>
              </div>
              </div>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-cyan-500/20 text-sm font-bold text-slate-100">Orange Cap — Most Runs</div>
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                <tr>
                  <th className="py-2.5 px-4">Player</th>
                  <th className="py-2.5 px-2 text-right">M</th>
                  <th className="py-2.5 px-2 text-right">Runs</th>
                  <th className="py-2.5 px-4 text-right">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {stats.batting.length === 0 ? (
                  <tr><td colSpan={4} className="py-6 text-center text-xs text-slate-400">No simulated innings yet.</td></tr>
                ) : (
                  stats.batting.map((b) => (
                    <tr key={b.playerId}>
                      <td className="py-2.5 px-4 font-medium text-slate-100">{b.playerName} <span className="text-xs font-mono text-slate-400">{b.franchiseCode}</span></td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{b.matches}</td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">{b.runs}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{b.strikeRate}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-cyan-500/20 text-sm font-bold text-slate-100">Purple Cap — Most Wickets</div>
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                <tr>
                  <th className="py-2.5 px-4">Player</th>
                  <th className="py-2.5 px-2 text-right">M</th>
                  <th className="py-2.5 px-2 text-right">Wkts</th>
                  <th className="py-2.5 px-4 text-right">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {stats.bowling.length === 0 ? (
                  <tr><td colSpan={4} className="py-6 text-center text-xs text-slate-400">No simulated innings yet.</td></tr>
                ) : (
                  stats.bowling.map((bw) => (
                    <tr key={bw.playerId}>
                      <td className="py-2.5 px-4 font-medium text-slate-100">{bw.playerName} <span className="text-xs font-mono text-slate-400">{bw.franchiseCode}</span></td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{bw.matches}</td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">{bw.wickets}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{bw.economy}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      )}

      {/* TAB: CHAT */}
      {tab === 'chat' && (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden flex flex-col max-w-3xl">
          <div className="px-5 py-3.5 border-b border-cyan-500/20 flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-slate-100">League Chat Session</span>
            <span className="text-[11px] text-slate-400">All tournament owners & host</span>
          </div>
          <div className="p-4 space-y-3 min-h-[260px] max-h-[420px] overflow-y-auto">
            {messages.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-10">Start a conversation with other franchise owners in this league.</p>
            ) : (
              messages.map((m) => {
                const isMe = dbUser?.id === m.userId;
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
                      className={`px-3 py-2 rounded-lg text-sm max-w-[85%] ${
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
          {dbUser && (myTeam || isCreator) && (
            <form onSubmit={handleSendChat} className="p-3 border-t border-cyan-500/20 flex items-center gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Write a message to the league..."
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
        </div>
      )}
    </div>
  );
}
