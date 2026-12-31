import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Clock, Gavel, Mic, Users, Volume2, VolumeX } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import { formatCurrencyLakhs, getPlayerCapacity, type PlayerCapacityCategory } from '../lib/format.ts';
import { getAuctionBlock } from '../lib/auction-blocks.ts';
import { isAuctionVoiceEnabled, playNotifySound, setAuctionVoiceEnabled, speakAuction } from '../lib/notify-sound.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useVoice } from '../context/VoiceContext.tsx';
import { FranchiseBadge } from './FranchiseBadge.tsx';
import type { AuctionSnapshot, SquadPlayerEntry, TeamWithFranchise, Tournament } from '../types/app.ts';

const AUCTION_IMG = '/src/assets/images/auction_hall_backdrop_1798386219412.jpg';

interface AuctionPanelProps {
  tournament: Tournament;
  teams: TeamWithFranchise[];
  squads: SquadPlayerEntry[];
  myTeam: TeamWithFranchise | null;
  isCreator: boolean;
  initialSnapshot: AuctionSnapshot | null;
  onUpdated: () => void;
  onViewSquad?: () => void;
}

export function AuctionPanel({
  tournament,
  teams,
  squads,
  myTeam,
  isCreator,
  initialSnapshot,
  onUpdated,
}: AuctionPanelProps) {
  const { dbUser } = useAuth();
  const { joined: voiceJoined, muted: voiceMuted, requestJoin, toggleMute, availableRoom } = useVoice();
  const [snap, setSnap] = useState<AuctionSnapshot | null>(initialSnapshot);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [poolTab, setPoolTab] = useState<'upcoming' | 'unsold' | 'sold'>('upcoming');
  const [poolSearch, setPoolSearch] = useState('');
  const [poolRole, setPoolRole] = useState<'all' | PlayerCapacityCategory>('all');
  const [poolBlock, setPoolBlock] = useState<string>('all');
  const [voiceOn, setVoiceOn] = useState<boolean>(() => (typeof window !== 'undefined' ? isAuctionVoiceEnabled() : true));
  const [hammerBanner, setHammerBanner] = useState<string | null>(null);

  // Inline squad viewer inside the Auction Table (never leaves the Auction tab)
  const [selectedSquadTeamId, setSelectedSquadTeamId] = useState<number>(
    () => myTeam?.team.id ?? teams[0]?.team.id ?? 0,
  );
  const [showInlineSquad, setShowInlineSquad] = useState(true);
  const [squadRoleFilter, setSquadRoleFilter] = useState<'all' | PlayerCapacityCategory>('all');
  const squadSectionRef = useRef<HTMLDivElement | null>(null);

  const lastTickRef = useRef<{ playerId: number; at: number } | null>(null);
  const lastWarnRef = useRef<string | null>(null);
  const lastPlayerIdRef = useRef<number | null>(null);
  const lastBidIdRef = useRef<number | null>(null);
  const refreshSeqRef = useRef(0);
  const lastVersionRef = useRef<number>(initialSnapshot?.state.version ?? -1);

  const applySnapshot = (next: AuctionSnapshot) => {
    setSnap((prev) => {
      if (
        prev &&
        prev.state.tournamentId === next.state.tournamentId &&
        next.state.version < prev.state.version
      ) {
        return prev;
      }
      lastVersionRef.current = Math.max(lastVersionRef.current, next.state.version);
      return next;
    });
  };

  const refresh = () => {
    const seq = ++refreshSeqRef.current;
    apiJson<AuctionSnapshot>(`/api/tournaments/${tournament.id}/auction`)
      .then((res) => {
        if (seq !== refreshSeqRef.current) return;
        applySnapshot(res);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (initialSnapshot) applySnapshot(initialSnapshot);
    else refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSnapshot, tournament.id]);

  // Keep selected squad team valid if teams list changes
  useEffect(() => {
    if (!teams.some((t) => t.team.id === selectedSquadTeamId)) {
      setSelectedSquadTeamId(myTeam?.team.id ?? teams[0]?.team.id ?? 0);
    }
  }, [teams, myTeam?.team.id, selectedSquadTeamId]);

  const jumpToTeamSquad = (teamId: number) => {
    setSelectedSquadTeamId(teamId);
    setShowInlineSquad(true);
    window.setTimeout(() => {
      squadSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  // Audible live bid chime whenever a new bid lands
  useEffect(() => {
    const newest = snap?.recentBids?.[0];
    if (!newest) return;
    if (lastBidIdRef.current !== null && newest.id > lastBidIdRef.current && newest.eventType === 'bid') {
      const tm = teams.find((t) => t.team.id === newest.teamId);
      playNotifySound('bid');
      if (voiceOn) {
        speakAuction(`${tm?.franchise.shortName ?? 'Bid'} bids ${formatCurrencyLakhs(newest.bidLakhs)}`);
      }
    }
    lastBidIdRef.current = newest.id;
  }, [snap?.recentBids, teams, voiceOn]);

  // Detect player transitions and announce the most recent sold/unsold gavel loudly
  useEffect(() => {
    const pid = snap?.state.currentPlayerId ?? null;
    if (lastPlayerIdRef.current !== null && pid !== lastPlayerIdRef.current) {
      const latestLot = snap?.recentBids?.find(
        (b) => b.playerId === lastPlayerIdRef.current && b.eventType === 'sold',
      );
      if (latestLot) {
        const tm = teams.find((t) => t.team.id === latestLot.teamId);
        const msg = `SOLD! ${latestLot.playerName} to ${tm?.franchise.shortName ?? 'team'} for ${formatCurrencyLakhs(latestLot.bidLakhs)}!`;
        setHammerBanner(msg);
        playNotifySound('gavel_sold');
        if (voiceOn) speakAuction(msg);
      } else {
        setHammerBanner('SKIPPED / UNSOLD — moving to next player.');
        playNotifySound('gavel_unsold');
        if (voiceOn) speakAuction('Player skipped. Unsold. Next player coming up.');
      }
      const clearId = window.setTimeout(() => setHammerBanner(null), 5000);
      lastPlayerIdRef.current = pid;
      return () => window.clearTimeout(clearId);
    }
    lastPlayerIdRef.current = pid;
  }, [snap?.state.currentPlayerId, snap?.recentBids, teams, voiceOn]);

  useEffect(() => {
    const id = setInterval(() => {
      if (!snap?.state.timerEndsAt || snap.state.status !== 'active' || !snap.state.currentPlayerId) {
        setSecondsLeft(0);
        return;
      }
      const diff = Math.max(0, Math.ceil((new Date(snap.state.timerEndsAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(diff);

      // Realistic final-5-second warning chime + auctioneer callout
      const warnKey = `${snap.state.currentPlayerId}-${diff}`;
      if ((diff === 5 || diff === 3 || diff === 1) && lastWarnRef.current !== warnKey) {
        lastWarnRef.current = warnKey;
        playNotifySound('tick');
        if (voiceOn && diff === 5) speakAuction('Going once!');
        if (voiceOn && diff === 3) speakAuction('Going twice!');
      }

      // Automatic fallback call when countdown reaches 0s so the auction never stalls
      if (diff === 0 && !busy) {
        const now = Date.now();
        const prev = lastTickRef.current;
        if (!prev || prev.playerId !== snap.state.currentPlayerId || now - prev.at > 2500) {
          lastTickRef.current = { playerId: snap.state.currentPlayerId, at: now };
          apiJson(`/api/tournaments/${tournament.id}/auction/tick`, {
            method: 'POST',
            body: JSON.stringify({ expectedPlayerId: snap.state.currentPlayerId }),
          })
            .then(() => {
              refresh();
              onUpdated();
            })
            .catch(() => {
              refresh();
            });
        }
      }
    }, 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap?.state.timerEndsAt, snap?.state.status, snap?.state.currentPlayerId, tournament.id, busy]);

  if (!snap) {
    return <div className="p-8 bg-[#142038] border border-cyan-500/20 rounded-xl text-sm text-slate-400">Loading Mega Auction hall...</div>;
  }

  const {
    state,
    currentPlayer,
    currentBlock,
    blockSummary = [],
    poolScope = 'full_pool',
    participatingFranchiseCodes = [],
    autoAiProxyTeamIds = [],
    takeoverReminders = [],
    onlineHumanCount = 0,
    requiredOnlineCount = 2,
    waitingForOnlineOwners = false,
    awaitingCreator = false,
    pausedReason = null,
    recentBids,
    currentLotContenders = [],
    squadCounts,
    nextBidLakhs,
    totalInPool,
    upcomingPlayers = [],
    unsoldPlayers = [],
    soldLots = [],
  } = snap;
  const autoAiProxySet = new Set(autoAiProxyTeamIds);
  const autoAiProxyCodes = teams
    .filter((t) => autoAiProxySet.has(t.team.id))
    .map((t) => t.franchise.code);
  const activeBlockLabel = currentBlock ?? (currentPlayer ? getAuctionBlock(currentPlayer) : null);
  const currentCapacity = currentPlayer ? getPlayerCapacity(currentPlayer) : null;
  const normalizedSearch = poolSearch.trim().toLowerCase();
  const matchFilter = (p: { name: string; country: string; role: string; bowlingStyle?: string | null; defaultFranchiseCode?: string | null }, block?: string) => {
    const cap = getPlayerCapacity(p);
    if (poolRole !== 'all' && cap.category !== poolRole) return false;
    if (poolBlock !== 'all' && block && block !== poolBlock) return false;
    if (!normalizedSearch) return true;
    return (
      p.name.toLowerCase().includes(normalizedSearch) ||
      p.country.toLowerCase().includes(normalizedSearch) ||
      cap.label.toLowerCase().includes(normalizedSearch) ||
      (p.defaultFranchiseCode ?? '').toLowerCase().includes(normalizedSearch)
    );
  };
  const filteredUpcoming = upcomingPlayers
    .map((p, idx) => ({ player: p, lotNumber: state.currentIndex + 2 + idx, block: getAuctionBlock(p) }))
    .filter(({ player, block }) => matchFilter(player, block));
  const filteredUnsold = unsoldPlayers.filter((p) => matchFilter(p, getAuctionBlock(p)));
  const filteredSold = soldLots.filter((s) => matchFilter(s.player, getAuctionBlock(s.player)));
  const highestBidder = teams.find((t) => t.team.id === state.currentBidderTeamId);
  const activeBidderTeamIds = new Set(currentLotContenders.filter((c) => c.bidCount > 0).map((c) => c.teamId));
  const hasPassed = myTeam ? state.passedTeamIds.includes(myTeam.team.id) : false;
  const isLeading = myTeam ? state.currentBidderTeamId === myTeam.team.id : false;
  const mySquadCount = myTeam ? (squadCounts.find((c) => c.teamId === myTeam.team.id)?.count ?? 0) : 0;
  const myOverseasCount = myTeam ? (squadCounts.find((c) => c.teamId === myTeam.team.id)?.overseasCount ?? 0) : 0;

  let bidDisabledReason: string | null = null;
  if (myTeam && currentPlayer) {
    if (awaitingCreator || state.status === 'awaiting_creator') {
      bidDisabledReason = 'Waiting for the tournament creator to approve and start the Mega Auction.';
    } else if (waitingForOnlineOwners || state.status === 'waiting_owners') {
      bidDisabledReason = `Auction paused — at least ${requiredOnlineCount} human owners must be online (${onlineHumanCount}/${requiredOnlineCount} online).`;
    } else if (state.status !== 'active') bidDisabledReason = 'Auction is not active.';
    else if (isLeading) bidDisabledReason = 'Your franchise holds the highest bid right now.';
    else if (hasPassed) bidDisabledReason = 'You passed on this player — wait for the next lot.';
    else if (mySquadCount >= tournament.maxSquadSize) bidDisabledReason = `Squad full (${tournament.maxSquadSize}/${tournament.maxSquadSize}).`;
    else if (currentPlayer.isOverseas && myOverseasCount >= tournament.maxOverseas) bidDisabledReason = `Overseas limit reached (${tournament.maxOverseas}/${tournament.maxOverseas}).`;
    else if (myTeam.team.purseRemainingLakhs < nextBidLakhs) bidDisabledReason = `Insufficient purse (${formatCurrencyLakhs(myTeam.team.purseRemainingLakhs)} left, need ${formatCurrencyLakhs(nextBidLakhs)}).`;
  }
  const canBid = Boolean(myTeam && currentPlayer && !bidDisabledReason);

  const act = async (path: string, body?: object) => {
    setError(null);
    setBusy(true);
    try {
      await apiJson(path, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      // Immediately fetch the latest authoritative auction state & parent tournament snapshot
      const latest = await apiJson<AuctionSnapshot>(`/api/tournaments/${tournament.id}/auction`);
      applySnapshot(latest);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auction action failed.');
      refresh();
    } finally {
      setBusy(false);
    }
  };

  // Inline squad viewer data for whichever team is tapped in the Auction Table
  const selectedSquadTeam = teams.find((t) => t.team.id === selectedSquadTeamId) ?? teams[0];
  const selectedSquadAll = squads
    .filter((s) => s.squad.teamId === selectedSquadTeam?.team.id)
    .sort((a, b) => b.player.overallRating - a.player.overallRating);
  const selectedSquadFiltered = selectedSquadAll.filter((entry) => {
    if (squadRoleFilter === 'all') return true;
    return getPlayerCapacity(entry.player).category === squadRoleFilter;
  });
  const selectedSquadOs = selectedSquadAll.filter((s) => s.player.isOverseas).length;
  const selectedSquadCapCount = (cat: PlayerCapacityCategory) =>
    selectedSquadAll.filter((s) => getPlayerCapacity(s.player).category === cat).length;

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Live Broadcast Stage */}
      <section className="relative rounded-xl overflow-hidden bg-[#111C33] border border-cyan-400/30 shadow-[0_14px_40px_-16px_rgba(34,211,238,0.26)] text-white">
        <img
          src={AUCTION_IMG}
          alt="Auction hall stage"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#111C33] via-[#111C33]/92 to-[#111C33]/70" />

        <div className="relative z-10 p-3.5 sm:p-6 lg:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
            <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300 font-medium">
              <Gavel className="w-4 h-4 shrink-0" />
              <span>Mega Auction · R{state.round} · Lot {Math.min(state.currentIndex + 1, totalInPool)}/{totalInPool} · {state.soldCount} Sold</span>
              {activeBlockLabel && (
                <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/25 border border-cyan-400/50 text-cyan-100 text-[11px] font-bold">
                  {activeBlockLabel}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !voiceOn;
                  setVoiceOn(next);
                  setAuctionVoiceEnabled(next);
                  if (next) speakAuction('Auction voice enabled!');
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 min-h-[34px] rounded-lg text-[11px] font-semibold border transition-colors ${
                  voiceOn
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/5 border-white/15 text-slate-300'
                }`}
              >
                {voiceOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{voiceOn ? 'Auctioneer ON' : 'Muted'}</span>
              </button>
              <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[11px] font-mono tabular-nums text-emerald-200">
                Online: {onlineHumanCount}/{requiredOnlineCount} min
              </span>
              <div className="font-mono text-sm tabular-nums text-white bg-black/25 px-2.5 py-1 rounded-lg border border-white/10">
                {awaitingCreator || state.status === 'awaiting_creator' ? (
                  <span className="text-amber-300 font-bold text-xs">Awaiting Host</span>
                ) : waitingForOnlineOwners || state.status === 'waiting_owners' ? (
                  <span className="text-amber-300 font-bold text-xs">Paused</span>
                ) : secondsLeft === 0 && currentPlayer ? (
                  <span className="text-amber-300 font-bold animate-pulse text-xs">Hammering…</span>
                ) : (
                  <span className={secondsLeft <= 5 ? 'text-red-400 font-bold' : 'text-cyan-300 font-bold'}>{secondsLeft}s</span>
                )}
              </div>
            </div>
          </div>

          {(awaitingCreator || state.status === 'awaiting_creator') && (
            <div className="mt-3.5 p-4 rounded-xl bg-amber-500/15 border border-amber-400/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-amber-200">
                  Creator Permission Required to Start Mega Auction
                </p>
                <p className="text-xs text-amber-100/90">
                  {isCreator
                    ? onlineHumanCount >= requiredOnlineCount
                      ? `All retentions are locked and ${onlineHumanCount} human owner(s) are online. Approve to start the Mega Auction.`
                      : `At least ${requiredOnlineCount} human owners must be online before starting (${onlineHumanCount}/${requiredOnlineCount} currently online).`
                    : `All retentions are locked — waiting for the tournament creator to approve and start the Mega Auction (${onlineHumanCount}/${requiredOnlineCount} online).`}
                </p>
              </div>
              {isCreator && (
                <button
                  type="button"
                  disabled={busy || onlineHumanCount < requiredOnlineCount}
                  onClick={() => act(`/api/tournaments/${tournament.id}/auction/start`)}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold whitespace-nowrap disabled:opacity-45"
                >
                  {busy ? 'Starting…' : 'Approve & Start Mega Auction'}
                </button>
              )}
            </div>
          )}

          {!awaitingCreator && state.status !== 'awaiting_creator' && (waitingForOnlineOwners || state.status === 'waiting_owners') && (
            <div className="mt-3.5 p-3.5 rounded-xl bg-amber-500/15 border border-amber-400/50 text-xs text-amber-100">
              <strong className="text-amber-200">Auction Paused:</strong>{' '}
              {pausedReason ?? `Waiting for at least ${requiredOnlineCount} human owners to be online (${onlineHumanCount}/${requiredOnlineCount} online).`}{' '}
              The auction resumes automatically once enough owners rejoin — even if AI temporarily took over inactive teams.
            </div>
          )}

          {hammerBanner && (
            <div className="mt-3.5 px-3.5 py-2.5 rounded-lg bg-cyan-500/15 border border-cyan-400/45 text-xs font-bold text-cyan-200 flex items-center gap-2">
              <Gavel className="w-4 h-4 text-amber-300 shrink-0" />
              <span>{hammerBanner}</span>
            </div>
          )}

          <div className="mt-3.5 px-3.5 py-2 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-xs text-emerald-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-emerald-300 shrink-0" />
              <span className="leading-snug">
                <strong>{poolScope === 'human_only_released' ? 'Human-Only Pool:' : 'Active Pool:'}</strong>{' '}
                {poolScope === 'human_only_released'
                  ? `Released from ${participatingFranchiseCodes.join(', ')}`
                  : participatingFranchiseCodes.length > 0
                    ? `Released across ${participatingFranchiseCodes.join(', ')}`
                    : 'All released players'}
                {' '}· {totalInPool} player{totalInPool === 1 ? '' : 's'}
              </span>
            </div>
            {dbUser && availableRoom && (
              <button
                type="button"
                onClick={() => (voiceJoined ? toggleMute() : requestJoin(availableRoom))}
                className="inline-flex items-center gap-1.5 px-2.5 min-h-[30px] rounded-md bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-semibold text-white whitespace-nowrap"
              >
                <Mic className="w-3 h-3 text-emerald-300" />
                <span>{voiceJoined ? (voiceMuted ? 'Mic Muted (Unmute)' : 'Voice Live (Mute)') : 'Use Mic Bar Above'}</span>
              </button>
            )}
          </div>

          {state.status === 'active' && takeoverReminders.filter((r) => r.status === 'warning').length > 0 && (
            <div className="mt-2.5 space-y-2">
              {takeoverReminders
                .filter((r) => r.status === 'warning')
                .map((r) => {
                  const secs = Math.max(0, Math.ceil((r.takeoverAt - Date.now()) / 1000));
                  const isMine = myTeam?.team.id === r.teamId;
                  return (
                    <div
                      key={r.key}
                      className="px-3.5 py-2 rounded-lg bg-cyan-500/15 border border-cyan-400/40 text-xs text-cyan-100 flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="inline-flex items-center gap-1.5 leading-snug">
                        <Clock className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                        <span>
                          <strong>In-Web Reminder ({r.franchiseCode}):</strong>{' '}
                          Owner away — AI takes over <strong>auction only</strong> in <strong>{secs}s</strong> if no response.
                        </span>
                      </span>
                      {isMine && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiJson(`/api/tournaments/${tournament.id}/auction/respond`, { method: 'POST' });
                            refresh();
                          }}
                          className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                        >
                          I&apos;m Here
                        </button>
                      )}
                    </div>
                  );
                })}
            </div>
          )}

          {autoAiProxyCodes.length > 0 && state.status === 'active' && (
            <div className="mt-2.5 px-3.5 py-2 rounded-lg bg-amber-500/15 border border-amber-400/40 text-xs text-amber-100 flex flex-wrap items-center gap-2">
              <span className="px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-400/50 text-[10px] font-bold uppercase tracking-wide text-amber-200">
                Auction AI Proxy
              </span>
              <span className="leading-snug">
                No response in 20s after reminder for <strong>{autoAiProxyCodes.join(', ')}</strong> — AI is handling their <strong>auction bids only</strong> (not matches) and hands control back when they return.
              </span>
            </div>
          )}

          {currentPlayer ? (
            <div className="pt-5 grid lg:grid-cols-3 gap-5 items-start">
              <div className="lg:col-span-2 space-y-2.5">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  {currentCapacity && (
                    <span className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold uppercase tracking-wide ${currentCapacity.badgeClass}`}>
                      {currentCapacity.label}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[11px] font-semibold text-slate-200">
                    {currentPlayer.isCapped ? 'Capped' : 'Uncapped'} · {currentPlayer.isOverseas ? 'OS' : 'IND'}
                  </span>
                  {currentPlayer.defaultFranchiseCode && (
                    <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[11px] font-medium text-cyan-200">
                      Ex-{currentPlayer.defaultFranchiseCode}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-300">
                  {currentPlayer.country} · Base {formatCurrencyLakhs(currentPlayer.basePriceLakhs)}
                </p>
                <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
                  {currentPlayer.name}
                </h2>
                <p className="text-xs sm:text-sm text-slate-200">
                  Bat: <strong className="text-white">{currentPlayer.battingStyle}</strong>
                  {' · '}
                  Bowl: <strong className="text-white">{currentPlayer.bowlingStyle && currentPlayer.bowlingStyle !== 'None' ? currentPlayer.bowlingStyle : 'Non-bowler'}</strong>
                </p>

                <div className="pt-2 grid grid-cols-4 sm:flex sm:flex-wrap gap-3 sm:gap-6 font-mono tabular-nums text-sm">
                  <div>
                    <p className="text-[11px] font-sans text-slate-400">Overall</p>
                    <p className="text-lg sm:text-xl font-bold text-white">{currentPlayer.overallRating}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-sans text-slate-400">Batting</p>
                    <p className="text-lg sm:text-xl font-bold text-emerald-300">{currentPlayer.battingRating}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-sans text-slate-400">Bowling</p>
                    <p className="text-lg sm:text-xl font-bold text-sky-300">{currentPlayer.bowlingRating}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-sans text-slate-400">Fielding</p>
                    <p className="text-lg sm:text-xl font-bold text-amber-300">{currentPlayer.fieldingRating}</p>
                  </div>
                </div>

                {/* Historical Career Snapshot */}
                <div className="pt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-slate-300">
                  <span>M: <strong className="text-white">{currentPlayer.historicalMatches}</strong></span>
                  <span>Runs: <strong className="text-emerald-300">{currentPlayer.historicalRuns}</strong></span>
                  <span>SR: <strong className="text-white">{currentPlayer.historicalSr.toFixed(1)}</strong></span>
                  <span>Wkts: <strong className="text-sky-300">{currentPlayer.historicalWickets}</strong></span>
                  <span>Econ: <strong className="text-white">{currentPlayer.historicalEcon > 0 ? currentPlayer.historicalEcon.toFixed(2) : '—'}</strong></span>
                </div>
              </div>

              <div className="bg-white/10 border border-white/15 rounded-xl p-4 sm:p-5 space-y-3.5">
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <p className="text-[11px] text-slate-300">Current Highest Bid</p>
                    <p className="text-2xl sm:text-3xl font-mono font-bold tabular-nums text-white mt-0.5">
                      {formatCurrencyLakhs(state.currentBidLakhs)}
                    </p>
                  </div>
                  {highestBidder && (
                    <span className="px-2 py-1 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold uppercase text-emerald-200">
                      Leading
                    </span>
                  )}
                </div>

                {highestBidder ? (
                  <div className="space-y-2 pt-2 border-t border-white/10">
                    <div className="flex items-center gap-3">
                      <FranchiseBadge
                        code={highestBidder.franchise.code}
                        primaryColor={highestBidder.franchise.primaryColor}
                        textColor={highestBidder.franchise.textColor}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-white truncate">
                          {highestBidder.franchise.name}
                        </p>
                        <p className="text-[11px] text-slate-300 truncate">
                          {highestBidder.team.isAi
                            ? 'AI Franchise'
                            : autoAiProxySet.has(highestBidder.team.id)
                              ? `${highestBidder.owner?.displayName ?? 'Human'} · AI Proxy (Away)`
                              : highestBidder.owner?.displayName ?? 'Human Owner'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums bg-black/25 rounded-lg px-2.5 py-1.5">
                      <span className="text-slate-300">Purse Left After Bid</span>
                      <span className="font-bold text-emerald-300">
                        {formatCurrencyLakhs(Math.max(0, highestBidder.team.purseRemainingLakhs - state.currentBidLakhs))}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-300 pt-2 border-t border-white/10">
                    Opening lot — awaiting first bid.
                  </p>
                )}

                {/* Contenders actively fighting for this player */}
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold uppercase tracking-wide text-cyan-200">
                      Bid Contenders ({currentLotContenders.filter((c) => c.bidCount > 0).length})
                    </span>
                    <span className="text-slate-400">Purse</span>
                  </div>
                  {currentLotContenders.length === 0 ? (
                    <p className="text-[11px] text-slate-400">No bids placed on this lot yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {currentLotContenders.map((c) => {
                        const tm = teams.find((t) => t.team.id === c.teamId);
                        if (!tm) return null;
                        return (
                          <div
                            key={c.teamId}
                            className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[11px] ${
                              c.isLeading
                                ? 'bg-emerald-500/20 border border-emerald-400/45'
                                : c.hasPassed
                                  ? 'bg-black/20 border border-white/10 opacity-65'
                                  : 'bg-white/5 border border-white/10'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <FranchiseBadge
                                code={tm.franchise.code}
                                primaryColor={tm.franchise.primaryColor}
                                textColor={tm.franchise.textColor}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="font-semibold text-white truncate">
                                  {tm.franchise.code}{' '}
                                  <span className={c.isLeading ? 'text-emerald-300' : c.hasPassed ? 'text-slate-400' : 'text-amber-200'}>
                                    {c.isLeading ? '· LEAD' : c.hasPassed ? '· PASS' : `· ${c.bidCount} bid${c.bidCount === 1 ? '' : 's'}`}
                                  </span>
                                </p>
                                {c.bidCount > 0 && (
                                  <p className="font-mono text-[10px] text-slate-300">
                                    High: {formatCurrencyLakhs(c.highestBidLakhs)}
                                  </p>
                                )}
                              </div>
                            </div>
                            <span className="font-mono font-semibold tabular-nums text-cyan-200 shrink-0">
                              {formatCurrencyLakhs(tm.team.purseRemainingLakhs)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="py-10 text-center">
              <p className="text-lg font-semibold text-white">All auction lots have been processed.</p>
            </div>
          )}

          {/* Action Bar: Bid / Pass / View Squad (Android thumb-friendly) */}
          {myTeam && currentPlayer && (
            <div className="mt-5 pt-4 border-t border-white/10 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-300 font-mono tabular-nums">
                  {myTeam.franchise.code} Purse: <strong className="text-white">{formatCurrencyLakhs(myTeam.team.purseRemainingLakhs)}</strong> · Squad: <strong className="text-white">{mySquadCount}/{tournament.maxSquadSize}</strong> · OS: <strong className="text-white">{myOverseasCount}/{tournament.maxOverseas}</strong>
                </div>

                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 w-full sm:w-auto">
                  <button
                    disabled={busy || !canBid}
                    onClick={() => act(`/api/tournaments/${tournament.id}/auction/bid`, { amountLakhs: nextBidLakhs })}
                    className="col-span-2 sm:col-span-1 min-h-[48px] sm:min-h-[42px] px-5 bg-[#0D6E4F] hover:bg-[#11845F] active:scale-[0.98] text-white text-sm font-bold rounded-xl sm:rounded-lg transition-all disabled:opacity-40 whitespace-nowrap"
                  >
                    {isLeading
                      ? 'Highest Bidder'
                      : hasPassed
                        ? 'Passed'
                        : `Bid ${formatCurrencyLakhs(nextBidLakhs)}`}
                  </button>
                  <button
                    disabled={busy || hasPassed || isLeading || state.status !== 'active' || waitingForOnlineOwners}
                    onClick={() => act(`/api/tournaments/${tournament.id}/auction/pass`)}
                    className="min-h-[46px] sm:min-h-[42px] px-4 bg-white/10 hover:bg-white/20 text-white border border-white/20 text-sm font-semibold rounded-xl sm:rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
                  >
                    Pass
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToTeamSquad(myTeam.team.id)}
                    className="min-h-[46px] sm:min-h-[42px] px-4 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-100 border border-cyan-400/40 text-sm font-semibold rounded-xl sm:rounded-lg transition-colors whitespace-nowrap"
                  >
                    View Squad
                  </button>
                </div>
              </div>
              {bidDisabledReason && !isLeading && (
                <p className="text-[11px] text-amber-200/95">{bidDisabledReason}</p>
              )}
            </div>
          )}
        </div>
      </section>

      {error && <div className="p-3.5 rounded-lg bg-red-500/12 border border-red-500/35 text-sm text-red-400">{error}</div>}

      {/* Creator Auction Controls */}
      {isCreator && (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-400">
            Host controls to settle the current hammer, fast-forward 10 lots, or complete the auction.
          </p>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <button
              disabled={busy || !currentPlayer || state.status !== 'active' || waitingForOnlineOwners}
              onClick={() => act(`/api/tournaments/${tournament.id}/auction/hammer`)}
              className="min-h-[42px] px-3.5 bg-slate-700/90 hover:bg-slate-600 text-white text-xs font-semibold rounded-lg disabled:opacity-40"
            >
              Hammer / Next
            </button>
            <button
              disabled={busy || !currentPlayer || state.status !== 'active' || waitingForOnlineOwners}
              onClick={() => act(`/api/tournaments/${tournament.id}/auction/fast-forward`, { lots: 10 })}
              className="min-h-[42px] px-3.5 border border-slate-600 hover:bg-slate-800/80 text-slate-200 text-xs font-semibold rounded-lg disabled:opacity-40"
            >
              {busy ? 'Running…' : 'Auto-Run 10 Lots'}
            </button>
            <button
              disabled={busy}
              onClick={() => act(`/api/tournaments/${tournament.id}/auction/complete`)}
              className="col-span-2 sm:col-span-1 min-h-[42px] px-3.5 bg-[#B45309] hover:bg-[#92400E] text-white text-xs font-semibold rounded-lg disabled:opacity-40"
            >
              Complete Auction &amp; Start League
            </button>
          </div>
        </div>
      )}

      {/* Auction Table: Franchise Purses, Capacities, Bid Status & Tap-to-View Squad */}
      <div className="grid lg:grid-cols-3 gap-5 sm:gap-6">
        <div className="lg:col-span-2 bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-sm font-bold text-slate-100">Auction Table — Purses, Capacity &amp; Contenders</span>
              <p className="text-[11px] text-cyan-300/90 mt-0.5">Tap any team to inspect its full squad right below</p>
            </div>
            <span className="text-[11px] text-slate-400">BAT · PACE · SPIN · AR · WK</span>
          </div>

          {/* Mobile Franchise Card List */}
          <div className="md:hidden divide-y divide-cyan-500/15">
            {teams.map((t) => {
              const sc = squadCounts.find((c) => c.teamId === t.team.id);
              const passed = state.passedTeamIds.includes(t.team.id);
              const leading = state.currentBidderTeamId === t.team.id;
              const contender = activeBidderTeamIds.has(t.team.id);
              const isSelected = selectedSquadTeam?.team.id === t.team.id && showInlineSquad;
              const projectedPurse = leading
                ? Math.max(0, t.team.purseRemainingLakhs - state.currentBidLakhs)
                : t.team.purseRemainingLakhs;
              return (
                <button
                  type="button"
                  key={t.team.id}
                  onClick={() => jumpToTeamSquad(t.team.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors active:bg-white/5 ${
                    isSelected
                      ? 'bg-cyan-500/12 border-l-2 border-cyan-400'
                      : leading
                        ? 'bg-emerald-500/10'
                        : contender
                          ? 'bg-amber-500/5'
                          : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FranchiseBadge
                        code={t.franchise.code}
                        primaryColor={t.franchise.primaryColor}
                        textColor={t.franchise.textColor}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-100 truncate">
                          {t.franchise.shortName}
                          <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                            {t.team.isAi ? 'AI' : t.owner?.displayName ?? 'Human'}
                          </span>
                          {autoAiProxySet.has(t.team.id) && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[9px] font-bold uppercase text-amber-200 align-middle">
                              AI Proxy
                            </span>
                          )}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] font-mono tabular-nums text-slate-300">
                          <span>Sq {sc?.count ?? 0}/{tournament.maxSquadSize}</span>
                          <span>OS {sc?.overseasCount ?? 0}/{tournament.maxOverseas}</span>
                          {leading ? (
                            <span className="font-sans font-bold uppercase text-emerald-300">Leading</span>
                          ) : contender ? (
                            <span className="font-sans font-bold uppercase text-amber-300">
                              {passed ? 'Passed' : 'Contender'}
                            </span>
                          ) : passed ? (
                            <span className="font-sans text-slate-400">Passed</span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <p className="text-sm font-bold text-slate-100">{formatCurrencyLakhs(t.team.purseRemainingLakhs)}</p>
                      {leading ? (
                        <p className="text-[10px] text-emerald-300">After: {formatCurrencyLakhs(projectedPurse)}</p>
                      ) : (
                        <p className="text-[10px] font-sans text-cyan-300">Squad ›</p>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-2 font-mono text-[11px] tabular-nums text-slate-400">
                    <span className="text-emerald-300">BAT {sc?.battersCount ?? 0}</span>
                    <span>·</span>
                    <span className="text-sky-300">PAC {sc?.pacersCount ?? 0}</span>
                    <span>·</span>
                    <span className="text-teal-300">SPN {sc?.spinnersCount ?? 0}</span>
                    <span>·</span>
                    <span className="text-fuchsia-300">AR {sc?.allRoundersCount ?? 0}</span>
                    <span>·</span>
                    <span className="text-amber-300">WK {sc?.keepersCount ?? 0}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Desktop Franchise Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                <tr>
                  <th className="py-2.5 px-4">Franchise &amp; Bid Status</th>
                  <th className="py-2.5 px-3">Owner</th>
                  <th className="py-2.5 px-3 text-right">Squad</th>
                  <th className="py-2.5 px-3 text-right">OS</th>
                  <th className="py-2.5 px-3 text-center">Capacity Breakdown</th>
                  <th className="py-2.5 px-4 text-right">Purse Left</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {teams.map((t) => {
                  const sc = squadCounts.find((c) => c.teamId === t.team.id);
                  const passed = state.passedTeamIds.includes(t.team.id);
                  const leading = state.currentBidderTeamId === t.team.id;
                  const contender = activeBidderTeamIds.has(t.team.id);
                  const isSelected = selectedSquadTeam?.team.id === t.team.id && showInlineSquad;
                  const projectedPurse = leading
                    ? Math.max(0, t.team.purseRemainingLakhs - state.currentBidLakhs)
                    : t.team.purseRemainingLakhs;
                  return (
                    <tr
                      key={t.team.id}
                      onClick={() => jumpToTeamSquad(t.team.id)}
                      className={`cursor-pointer transition-colors hover:bg-cyan-500/10 ${
                        isSelected
                          ? 'bg-cyan-500/12'
                          : leading
                            ? 'bg-emerald-500/10'
                            : contender
                              ? 'bg-amber-500/5'
                              : ''
                      }`}
                    >
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <FranchiseBadge code={t.franchise.code} primaryColor={t.franchise.primaryColor} textColor={t.franchise.textColor} size="sm" />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-100 whitespace-nowrap">
                              {t.franchise.shortName}
                              {isSelected && <span className="ml-1.5 text-[10px] font-semibold text-cyan-300">Viewing</span>}
                            </p>
                            {leading ? (
                              <span className="text-[10px] font-bold uppercase text-emerald-300">Leading · {formatCurrencyLakhs(state.currentBidLakhs)}</span>
                            ) : contender ? (
                              <span className="text-[10px] font-bold uppercase text-amber-300">
                                {passed ? 'Contended (Passed)' : 'Active Contender'}
                              </span>
                            ) : passed ? (
                              <span className="text-[10px] text-slate-400">Passed</span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-400 whitespace-nowrap">
                        <span>{t.team.isAi ? 'AI' : t.owner?.displayName ?? 'Human'}</span>
                        {autoAiProxySet.has(t.team.id) && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[10px] font-bold uppercase text-amber-200">
                            AI Proxy (Away)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">{sc?.count ?? 0}/{tournament.maxSquadSize}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">{sc?.overseasCount ?? 0}/{tournament.maxOverseas}</td>
                      <td className="py-2.5 px-3 text-center font-mono text-[11px] tabular-nums text-slate-300 whitespace-nowrap">
                        <span className="text-emerald-300">{sc?.battersCount ?? 0}</span>
                        {' · '}
                        <span className="text-sky-300">{sc?.pacersCount ?? 0}</span>
                        {' · '}
                        <span className="text-teal-300">{sc?.spinnersCount ?? 0}</span>
                        {' · '}
                        <span className="text-fuchsia-300">{sc?.allRoundersCount ?? 0}</span>
                        {' · '}
                        <span className="text-amber-300">{sc?.keepersCount ?? 0}</span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <p className="font-semibold text-slate-100">{formatCurrencyLakhs(t.team.purseRemainingLakhs)}</p>
                        {leading && (
                          <p className="text-[10px] text-emerald-300">After: {formatCurrencyLakhs(projectedPurse)}</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 sm:px-5 py-3.5 border-b border-cyan-500/20 text-sm font-bold text-slate-100">
            Recent Auction Activity
          </div>
          <div className="divide-y divide-cyan-500/15 max-h-[360px] lg:max-h-[420px] overflow-y-auto">
            {recentBids.length === 0 ? (
              <p className="p-5 text-xs text-slate-400">Bids and sold hammers will appear here live.</p>
            ) : (
              recentBids.map((b) => {
                const tm = teams.find((x) => x.team.id === b.teamId);
                return (
                  <div key={b.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-100 truncate">{b.playerName}</p>
                      <p className="text-slate-400">
                        {tm?.franchise.code ?? 'Team'} · {b.eventType.toUpperCase()}
                      </p>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-slate-200 shrink-0">
                      {b.eventType === 'pass' ? '—' : formatCurrencyLakhs(b.bidLakhs)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Inline Franchise Squad Viewer inside the Auction Table */}
      <section
        ref={squadSectionRef}
        className="bg-[#142038] border border-cyan-500/25 rounded-xl overflow-hidden scroll-mt-32"
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-4 h-4 text-cyan-300 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-100">
                Auction Squad Inspector — Stay Right in Auction
              </h3>
              <p className="text-[11px] text-slate-400">
                Live rosters for every franchise updated instantly as players sell.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowInlineSquad((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-cyan-500/30 bg-[#0F192D] hover:border-cyan-400/60 text-xs font-semibold text-cyan-200"
          >
            <span>{showInlineSquad ? 'Hide Squad' : 'Show Squad'}</span>
            {showInlineSquad ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {showInlineSquad && selectedSquadTeam && (
          <>
            {/* Horizontal Franchise Switcher Pills */}
            <div className="px-4 sm:px-5 py-3 border-b border-cyan-500/15 bg-[#0F192D]/60 flex items-center gap-2 overflow-x-auto no-scrollbar">
              {teams.map((t) => {
                const count = squads.filter((s) => s.squad.teamId === t.team.id).length;
                const active = selectedSquadTeam.team.id === t.team.id;
                return (
                  <button
                    key={t.team.id}
                    type="button"
                    onClick={() => setSelectedSquadTeamId(t.team.id)}
                    className={`inline-flex items-center gap-2 px-3 min-h-[38px] rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-cyan-500/20 border-cyan-400/60 text-white'
                        : 'bg-[#142038] border-slate-700 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <FranchiseBadge
                      code={t.franchise.code}
                      primaryColor={t.franchise.primaryColor}
                      textColor={t.franchise.textColor}
                      size="sm"
                    />
                    <span>{t.franchise.code}</span>
                    <span className="font-mono text-[10px] text-slate-400">{count}</span>
                  </button>
                );
              })}
            </div>

            {/* Selected Squad Summary & Role Filter */}
            <div className="px-4 sm:px-5 py-3.5 border-b border-cyan-500/15 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <FranchiseBadge
                  code={selectedSquadTeam.franchise.code}
                  primaryColor={selectedSquadTeam.franchise.primaryColor}
                  textColor={selectedSquadTeam.franchise.textColor}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate">
                    {selectedSquadTeam.franchise.name}
                    <span className="ml-2 text-[11px] font-normal text-slate-400">
                      {selectedSquadTeam.team.isAi ? 'AI Franchise' : selectedSquadTeam.owner?.displayName ?? 'Human'}
                    </span>
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-300 mt-0.5">
                    Squad {selectedSquadAll.length}/{tournament.maxSquadSize} · OS {selectedSquadOs}/{tournament.maxOverseas} · Purse {formatCurrencyLakhs(selectedSquadTeam.team.purseRemainingLakhs)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(
                  [
                    { id: 'all', label: `All (${selectedSquadAll.length})` },
                    { id: 'batter', label: `BAT (${selectedSquadCapCount('batter')})` },
                    { id: 'wicketkeeper', label: `WK (${selectedSquadCapCount('wicketkeeper')})` },
                    { id: 'all_rounder', label: `AR (${selectedSquadCapCount('all_rounder')})` },
                    { id: 'pace_bowler', label: `Pace (${selectedSquadCapCount('pace_bowler')})` },
                    { id: 'spinner', label: `Spin (${selectedSquadCapCount('spinner')})` },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setSquadRoleFilter(pill.id)}
                    className={`px-2.5 min-h-[34px] rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      squadRoleFilter === pill.id
                        ? 'bg-emerald-500/20 border-emerald-400/55 text-emerald-200'
                        : 'border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile Squad Cards */}
            <div className="md:hidden divide-y divide-cyan-500/15 max-h-[360px] overflow-y-auto">
              {selectedSquadFiltered.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-400">
                  {selectedSquadAll.length === 0 ? 'No players in this squad yet.' : 'No players match this capacity filter.'}
                </p>
              ) : (
                selectedSquadFiltered.map(({ squad, player }) => {
                  const cap = getPlayerCapacity(player);
                  return (
                    <div key={squad.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-100 truncate">
                          {player.name}
                          {player.isOverseas && <span className="ml-1.5 text-[10px] font-bold text-amber-300">OS</span>}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${cap.badgeClass}`}>
                            {cap.label}
                          </span>
                          <span className="text-[10px] text-slate-400 capitalize">{squad.acquisitionType}</span>
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <p className="text-xs font-bold text-emerald-300">{formatCurrencyLakhs(squad.priceLakhs)}</p>
                        <p className="text-[10px] text-slate-400">OVR {player.overallRating} · {player.battingRating}/{player.bowlingRating}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Squad Table */}
            <div className="hidden md:block overflow-x-auto max-h-[360px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left sticky top-0">
                  <tr>
                    <th className="py-2.5 px-4">Player</th>
                    <th className="py-2.5 px-3">Capacity</th>
                    <th className="py-2.5 px-3">Origin</th>
                    <th className="py-2.5 px-3 text-right">OVR</th>
                    <th className="py-2.5 px-3 text-right">BAT / BOWL</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-4 text-right">Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cyan-500/15">
                  {selectedSquadFiltered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-xs text-slate-400">
                        {selectedSquadAll.length === 0 ? 'No players acquired by this franchise yet.' : 'No players match this capacity filter.'}
                      </td>
                    </tr>
                  ) : (
                    selectedSquadFiltered.map(({ squad, player }) => {
                      const cap = getPlayerCapacity(player);
                      return (
                        <tr key={squad.id} className="hover:bg-slate-800/50">
                          <td className="py-2.5 px-4 font-medium text-slate-100">{player.name}</td>
                          <td className="py-2.5 px-3">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${cap.badgeClass}`}>
                              {cap.label}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-400 whitespace-nowrap">
                            {player.country}{player.isOverseas ? ' (OS)' : ''}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-100">
                            {player.overallRating}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-400">
                            {player.battingRating} / {player.bowlingRating}
                          </td>
                          <td className="py-2.5 px-3 text-xs capitalize text-slate-400">{squad.acquisitionType}</td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums text-emerald-300 whitespace-nowrap">
                            {formatCurrencyLakhs(squad.priceLakhs)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Auction Pool & Upcoming Lots Viewer */}
      <section className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-cyan-500/20 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setPoolTab('upcoming')}
              className={`px-3 min-h-[38px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                poolTab === 'upcoming' ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
              }`}
            >
              Upcoming ({upcomingPlayers.length})
            </button>
            <button
              type="button"
              onClick={() => setPoolTab('unsold')}
              className={`px-3 min-h-[38px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                poolTab === 'unsold' ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
              }`}
            >
              Unsold ({unsoldPlayers.length})
            </button>
            <button
              type="button"
              onClick={() => setPoolTab('sold')}
              className={`px-3 min-h-[38px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                poolTab === 'sold' ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
              }`}
            >
              Sold ({soldLots.length})
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={poolSearch}
              onChange={(e) => setPoolSearch(e.target.value)}
              placeholder="Search player or country..."
              className="px-3 min-h-[40px] text-xs border border-slate-700 rounded-lg bg-[#0F192D] text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-400/35 w-full sm:w-48"
            />
            <div className="grid grid-cols-2 sm:flex gap-2">
              <select
                value={poolBlock}
                onChange={(e) => setPoolBlock(e.target.value)}
                className="px-2.5 min-h-[40px] text-xs border border-slate-700 rounded-lg bg-[#142038] text-slate-100 w-full sm:max-w-[200px]"
              >
                <option value="all">All Blocks ({upcomingPlayers.length})</option>
                {blockSummary.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name} ({b.count})
                  </option>
                ))}
              </select>
              <select
                value={poolRole}
                onChange={(e) => setPoolRole(e.target.value as typeof poolRole)}
                className="px-2.5 min-h-[40px] text-xs border border-slate-700 rounded-lg bg-[#142038] text-slate-100 w-full"
              >
                <option value="all">All Capacities</option>
                <option value="batter">Batter</option>
                <option value="wicketkeeper">Wicketkeeper</option>
                <option value="all_rounder">All-Rounder</option>
                <option value="pace_bowler">Pace Bowler</option>
                <option value="spinner">Spinner</option>
              </select>
            </div>
          </div>
        </div>

        {poolTab === 'upcoming' && blockSummary.length > 0 && (
          <div className="px-4 sm:px-5 py-2.5 border-b border-cyan-500/15 bg-[#0F192D]/60 flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setPoolBlock('all')}
              className={`px-2.5 min-h-[32px] rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                poolBlock === 'all'
                  ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-100'
                  : 'border-slate-700 text-slate-300 hover:text-white'
              }`}
            >
              All Blocks
            </button>
            {blockSummary.map((b) => (
              <button
                type="button"
                key={b.name}
                onClick={() => setPoolBlock(b.name)}
                className={`px-2.5 min-h-[32px] rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  poolBlock === b.name
                    ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-100'
                    : 'border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                {b.name} ({b.count})
              </button>
            ))}
          </div>
        )}

        {/* Mobile Cards for Pool Viewer */}
        <div className="md:hidden divide-y divide-cyan-500/15 max-h-[420px] overflow-y-auto">
          {poolTab === 'upcoming' && (
            filteredUpcoming.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">
                {upcomingPlayers.length === 0 ? 'No remaining lots in this round.' : 'No upcoming players match your filter.'}
              </p>
            ) : (
              filteredUpcoming.map(({ player, lotNumber }) => {
                const cap = getPlayerCapacity(player);
                return (
                  <div key={player.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-100 truncate">
                        <span className="font-mono text-xs text-slate-400 mr-1.5">#{lotNumber}</span>
                        {player.name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${cap.badgeClass}`}>{cap.label}</span>
                        <span className="text-[10px] text-slate-400">{player.country}{player.isOverseas ? ' (OS)' : ''}</span>
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <p className="text-xs font-bold text-slate-100">{formatCurrencyLakhs(player.basePriceLakhs)}</p>
                      <p className="text-[10px] text-slate-400">OVR {player.overallRating}</p>
                    </div>
                  </div>
                );
              })
            )
          )}

          {poolTab === 'unsold' && (
            filteredUnsold.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">
                {unsoldPlayers.length === 0 ? 'No players in the unsold queue yet.' : 'No unsold players match your filter.'}
              </p>
            ) : (
              filteredUnsold.map((player) => {
                const cap = getPlayerCapacity(player);
                return (
                  <div key={player.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-100 truncate">{player.name}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${cap.badgeClass}`}>{cap.label}</span>
                        <span className="text-[10px] text-slate-400">{player.country}{player.isOverseas ? ' (OS)' : ''}</span>
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <p className="text-xs font-bold text-slate-100">{formatCurrencyLakhs(player.basePriceLakhs)}</p>
                      <p className="text-[10px] text-slate-400">OVR {player.overallRating}</p>
                    </div>
                  </div>
                );
              })
            )
          )}

          {poolTab === 'sold' && (
            filteredSold.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">
                {soldLots.length === 0 ? 'No players sold yet.' : 'No sold players match your filter.'}
              </p>
            ) : (
              filteredSold.map((lot) => {
                const tm = teams.find((x) => x.team.id === lot.teamId);
                const cap = getPlayerCapacity(lot.player);
                return (
                  <div key={lot.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-100 truncate">{lot.player.name}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${cap.badgeClass}`}>{cap.label}</span>
                        {tm && <span className="text-[10px] font-semibold text-cyan-200">{tm.franchise.code}</span>}
                        <span className="text-[10px] text-slate-400">R{lot.round}</span>
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <p className="text-xs font-bold text-emerald-400">{formatCurrencyLakhs(lot.bidLakhs)}</p>
                      {tm && <p className="text-[10px] text-slate-400">Left {formatCurrencyLakhs(tm.team.purseRemainingLakhs)}</p>}
                    </div>
                  </div>
                );
              })
            )
          )}
        </div>

        {/* Desktop Pool Viewer Table */}
        <div className="hidden md:block overflow-x-auto max-h-[420px] overflow-y-auto">
          {poolTab === 'upcoming' && (
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left sticky top-0">
                <tr>
                  <th className="py-2.5 px-4">Lot</th>
                  <th className="py-2.5 px-3">Player</th>
                  <th className="py-2.5 px-3">Capacity</th>
                  <th className="py-2.5 px-3">Country / Prev</th>
                  <th className="py-2.5 px-3 text-right">OVR</th>
                  <th className="py-2.5 px-3 text-right">BAT / BOWL</th>
                  <th className="py-2.5 px-4 text-right">Base Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {filteredUpcoming.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-slate-400">
                      {upcomingPlayers.length === 0 ? 'No remaining lots in this round.' : 'No upcoming players match your filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredUpcoming.map(({ player, lotNumber }) => {
                    const cap = getPlayerCapacity(player);
                    return (
                      <tr key={player.id} className="hover:bg-slate-800/50">
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-400 tabular-nums">#{lotNumber}</td>
                        <td className="py-2.5 px-3">
                          <p className="font-medium text-slate-100">{player.name}</p>
                          <p className="text-[10px] text-slate-400">{player.isCapped ? 'Capped' : 'Uncapped'} · {player.bowlingStyle && player.bowlingStyle !== 'None' ? player.bowlingStyle : player.battingStyle}</p>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${cap.badgeClass}`}>
                            {cap.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-400 whitespace-nowrap">
                          {player.country}{player.isOverseas ? ' (OS)' : ''}
                          {player.defaultFranchiseCode ? ` · ${player.defaultFranchiseCode}` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-100">
                          {player.overallRating}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-400">
                          {player.battingRating} / {player.bowlingRating}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums text-slate-200">
                          {formatCurrencyLakhs(player.basePriceLakhs)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}

          {poolTab === 'unsold' && (
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left sticky top-0">
                <tr>
                  <th className="py-2.5 px-4">Player</th>
                  <th className="py-2.5 px-3">Capacity</th>
                  <th className="py-2.5 px-3">Country / Prev</th>
                  <th className="py-2.5 px-3 text-right">OVR</th>
                  <th className="py-2.5 px-4 text-right">Base Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {filteredUnsold.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                      {unsoldPlayers.length === 0 ? 'No players in the unsold queue yet.' : 'No unsold players match your filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredUnsold.map((player) => {
                    const cap = getPlayerCapacity(player);
                    return (
                      <tr key={player.id} className="hover:bg-slate-800/50">
                        <td className="py-2.5 px-4 font-medium text-slate-100">{player.name}</td>
                        <td className="py-2.5 px-3">
                          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${cap.badgeClass}`}>
                            {cap.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-400 whitespace-nowrap">
                          {player.country}{player.isOverseas ? ' (OS)' : ''}
                          {player.defaultFranchiseCode ? ` · ${player.defaultFranchiseCode}` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-100">
                          {player.overallRating}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums text-slate-200">
                          {formatCurrencyLakhs(player.basePriceLakhs)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}

          {poolTab === 'sold' && (
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left sticky top-0">
                <tr>
                  <th className="py-2.5 px-4">Player</th>
                  <th className="py-2.5 px-3">Capacity</th>
                  <th className="py-2.5 px-3">Sold To</th>
                  <th className="py-2.5 px-3 text-right">Team Purse</th>
                  <th className="py-2.5 px-3">Contenders</th>
                  <th className="py-2.5 px-3 text-right">Round</th>
                  <th className="py-2.5 px-4 text-right">Hammer Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {filteredSold.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-slate-400">
                      {soldLots.length === 0 ? 'No players sold yet.' : 'No sold players match your filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredSold.map((lot) => {
                    const tm = teams.find((x) => x.team.id === lot.teamId);
                    const cap = getPlayerCapacity(lot.player);
                    const contenderCodes = (lot.contenderTeamIds ?? [lot.teamId])
                      .map((id) => teams.find((x) => x.team.id === id)?.franchise.code)
                      .filter((c): c is string => Boolean(c));
                    return (
                      <tr key={lot.id} className="hover:bg-slate-800/50">
                        <td className="py-2.5 px-4">
                          <p className="font-medium text-slate-100">{lot.player.name}</p>
                          <p className="text-[10px] text-slate-400">{lot.player.country}{lot.player.isOverseas ? ' (OS)' : ''}</p>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${cap.badgeClass}`}>
                            {cap.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          {tm ? (
                            <div className="inline-flex items-center gap-2 whitespace-nowrap">
                              <FranchiseBadge
                                code={tm.franchise.code}
                                primaryColor={tm.franchise.primaryColor}
                                textColor={tm.franchise.textColor}
                                size="sm"
                              />
                              <span className="text-xs font-medium text-slate-200">{tm.franchise.shortName}</span>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-cyan-200 whitespace-nowrap">
                          {tm ? formatCurrencyLakhs(tm.team.purseRemainingLakhs) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-300">
                          <span className="font-mono font-semibold text-amber-200 mr-1">
                            {contenderCodes.length}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            ({contenderCodes.join(', ')})
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-400">R{lot.round}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums text-emerald-400 whitespace-nowrap">
                          {formatCurrencyLakhs(lot.bidLakhs)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
