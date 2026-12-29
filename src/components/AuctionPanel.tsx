import { useEffect, useRef, useState } from 'react';
import { Gavel, Volume2, VolumeX } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import { formatCurrencyLakhs, formatRole } from '../lib/format.ts';
import { getAuctionBlock } from '../lib/auction-blocks.ts';
import { isAuctionVoiceEnabled, playNotifySound, setAuctionVoiceEnabled, speakAuction } from '../lib/notify-sound.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { FranchiseBadge } from './FranchiseBadge.tsx';
import { VoiceRoomBar } from './VoiceRoomBar.tsx';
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
  onViewSquad: () => void;
}

export function AuctionPanel({
  tournament,
  teams,
  myTeam,
  isCreator,
  initialSnapshot,
  onUpdated,
  onViewSquad,
}: AuctionPanelProps) {
  const { dbUser } = useAuth();
  const [snap, setSnap] = useState<AuctionSnapshot | null>(initialSnapshot);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [poolTab, setPoolTab] = useState<'upcoming' | 'unsold' | 'sold'>('upcoming');
  const [poolSearch, setPoolSearch] = useState('');
  const [poolRole, setPoolRole] = useState<'all' | 'batter' | 'bowler' | 'all_rounder' | 'wicketkeeper'>('all');
  const [poolBlock, setPoolBlock] = useState<string>('all');
  const [voiceOn, setVoiceOn] = useState<boolean>(() => (typeof window !== 'undefined' ? isAuctionVoiceEnabled() : true));
  const [hammerBanner, setHammerBanner] = useState<string | null>(null);
  const lastTickRef = useRef<{ playerId: number; at: number } | null>(null);
  const lastWarnRef = useRef<string | null>(null);
  const lastPlayerIdRef = useRef<number | null>(null);
  const lastBidIdRef = useRef<number | null>(null);

  const refresh = () => {
    apiJson<AuctionSnapshot>(`/api/tournaments/${tournament.id}/auction`)
      .then((res) => setSnap(res))
      .catch(() => {});
  };

  useEffect(() => {
    if (initialSnapshot) setSnap(initialSnapshot);
    else refresh();
  }, [initialSnapshot, tournament.id]);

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
        setHammerBanner('UNSOLD — moving to next player.');
        playNotifySound('gavel_unsold');
        if (voiceOn) speakAuction('Unsold. Next player coming up.');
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
      if (diff === 0) {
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
  }, [snap?.state.timerEndsAt, snap?.state.status, snap?.state.currentPlayerId, tournament.id]);

  if (!snap) {
    return <div className="p-8 bg-[#142038] border border-cyan-500/20 rounded-xl text-sm text-slate-400">Loading Mega Auction hall...</div>;
  }

  const {
    state,
    currentPlayer,
    currentBlock,
    blockSummary = [],
    recentBids,
    squadCounts,
    nextBidLakhs,
    totalInPool,
    upcomingPlayers = [],
    unsoldPlayers = [],
    soldLots = [],
  } = snap;
  const activeBlockLabel = currentBlock ?? (currentPlayer ? getAuctionBlock(currentPlayer) : null);
  const normalizedSearch = poolSearch.trim().toLowerCase();
  const matchFilter = (name: string, country: string, role: string, block?: string) => {
    if (poolRole !== 'all' && role !== poolRole) return false;
    if (poolBlock !== 'all' && block && block !== poolBlock) return false;
    if (!normalizedSearch) return true;
    return name.toLowerCase().includes(normalizedSearch) || country.toLowerCase().includes(normalizedSearch);
  };
  const filteredUpcoming = upcomingPlayers
    .map((p, idx) => ({ player: p, lotNumber: state.currentIndex + 2 + idx, block: getAuctionBlock(p) }))
    .filter(({ player, block }) => matchFilter(player.name, player.country, player.role, block));
  const filteredUnsold = unsoldPlayers.filter((p) => matchFilter(p.name, p.country, p.role, getAuctionBlock(p)));
  const filteredSold = soldLots.filter((s) => matchFilter(s.player.name, s.player.country, s.player.role, getAuctionBlock(s.player)));
  const highestBidder = teams.find((t) => t.team.id === state.currentBidderTeamId);
  const hasPassed = myTeam ? state.passedTeamIds.includes(myTeam.team.id) : false;
  const isLeading = myTeam ? state.currentBidderTeamId === myTeam.team.id : false;
  const mySquadCount = myTeam ? (squadCounts.find((c) => c.teamId === myTeam.team.id)?.count ?? 0) : 0;
  const myOverseasCount = myTeam ? (squadCounts.find((c) => c.teamId === myTeam.team.id)?.overseasCount ?? 0) : 0;

  const canBid =
    Boolean(myTeam) &&
    state.status === 'active' &&
    Boolean(currentPlayer) &&
    !hasPassed &&
    !isLeading &&
    (myTeam?.team.purseRemainingLakhs ?? 0) >= nextBidLakhs &&
    mySquadCount < tournament.maxSquadSize &&
    (!currentPlayer?.isOverseas || myOverseasCount < tournament.maxOverseas);

  const act = async (path: string, body?: object) => {
    setError(null);
    setBusy(true);
    try {
      await apiJson(path, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      refresh();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auction action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Live Broadcast Stage */}
      <section className="relative rounded-xl overflow-hidden bg-[#111C33] border border-cyan-400/30 shadow-[0_14px_40px_-16px_rgba(34,211,238,0.26)] text-white">
        <img
          src={AUCTION_IMG}
          alt="Auction hall stage"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#111C33] via-[#111C33]/90 to-[#111C33]/65" />

        <div className="relative z-10 p-4 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/10">
            <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300 font-medium">
              <Gavel className="w-4 h-4 shrink-0" />
              <span>Mega Auction · Round {state.round} · Lot {Math.min(state.currentIndex + 1, totalInPool)} of {totalInPool} · {state.soldCount} Sold</span>
              {activeBlockLabel && (
                <span className="ml-1 px-2.5 py-0.5 rounded-full bg-cyan-500/25 border border-cyan-400/50 text-cyan-100 text-[11px] font-bold">
                  {activeBlockLabel}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  const next = !voiceOn;
                  setVoiceOn(next);
                  setAuctionVoiceEnabled(next);
                  if (next) speakAuction('Auction voice enabled!');
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  voiceOn
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/5 border-white/15 text-slate-300'
                }`}
              >
                {voiceOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{voiceOn ? 'Auctioneer ON' : 'Auctioneer Muted'}</span>
              </button>
              <div className="font-mono text-sm tabular-nums text-white">
                {secondsLeft === 0 && currentPlayer ? (
                  <span className="text-amber-300 font-bold animate-pulse">Going once… Hammering!</span>
                ) : (
                  <>
                    Timer: <span className={secondsLeft <= 5 ? 'text-red-400 font-bold' : 'text-cyan-300 font-bold'}>{secondsLeft}s</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {hammerBanner && (
            <div className="mt-4 px-4 py-2.5 rounded-lg bg-cyan-500/15 border border-cyan-400/45 text-xs font-bold text-cyan-200 flex items-center gap-2">
              <Gavel className="w-4 h-4 text-amber-300 shrink-0" />
              <span>{hammerBanner}</span>
            </div>
          )}

          {dbUser && (myTeam || isCreator) && (
            <div className="pt-4">
              <VoiceRoomBar
                room={`voice:auction:${tournament.id}`}
                label="Auction Voice Room — All Team Owners"
                userId={dbUser.id}
                displayName={myTeam ? `${dbUser.displayName} (${myTeam.franchise.code})` : dbUser.displayName}
                tone="dark"
              />
            </div>
          )}

          {currentPlayer ? (
            <div className="pt-6 grid lg:grid-cols-3 gap-6 items-center">
              <div className="lg:col-span-2 space-y-3">
                <p className="text-xs text-slate-300">
                  {formatRole(currentPlayer.role)} · {currentPlayer.country}{currentPlayer.isOverseas ? ' (Overseas)' : ' (Domestic)'} · Base {formatCurrencyLakhs(currentPlayer.basePriceLakhs)}
                </p>
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
                  {currentPlayer.name}
                </h2>
                <p className="text-sm text-slate-300">
                  {currentPlayer.battingStyle} · {currentPlayer.bowlingStyle}
                </p>

                <div className="pt-2 flex flex-wrap gap-6 font-mono tabular-nums text-sm">
                  <div>
                    <p className="text-[11px] font-sans text-slate-400">Overall</p>
                    <p className="text-xl font-bold text-white">{currentPlayer.overallRating}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-sans text-slate-400">Batting</p>
                    <p className="text-xl font-bold text-emerald-300">{currentPlayer.battingRating}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-sans text-slate-400">Bowling</p>
                    <p className="text-xl font-bold text-sky-300">{currentPlayer.bowlingRating}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-sans text-slate-400">Fielding</p>
                    <p className="text-xl font-bold text-amber-300">{currentPlayer.fieldingRating}</p>
                  </div>
                </div>
              </div>

              <div className="bg-white/10 border border-white/15 rounded-xl p-5 space-y-4">
                <div>
                  <p className="text-xs text-slate-300">Current Highest Bid</p>
                  <p className="text-3xl font-mono font-bold tabular-nums text-white mt-0.5">
                    {formatCurrencyLakhs(state.currentBidLakhs)}
                  </p>
                </div>

                {highestBidder ? (
                  <div className="flex items-center gap-3 pt-2 border-t border-white/10">
                    <FranchiseBadge
                      code={highestBidder.franchise.code}
                      primaryColor={highestBidder.franchise.primaryColor}
                      textColor={highestBidder.franchise.textColor}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {highestBidder.franchise.name}
                      </p>
                      <p className="text-[11px] text-slate-300">
                        {highestBidder.team.isAi ? 'AI Franchise' : highestBidder.owner?.displayName ?? 'Human Owner'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-300 pt-2 border-t border-white/10">
                    Opening lot — awaiting first bid.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="py-10 text-center">
              <p className="text-lg font-semibold text-white">All auction lots have been processed.</p>
            </div>
          )}

          {/* Action Bar: Exactly Bid / Pass / View Squad (Android thumb-friendly) */}
          {myTeam && currentPlayer && (
            <div className="mt-5 pt-4 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-300 font-mono tabular-nums">
                {myTeam.franchise.code} Purse: <strong className="text-white">{formatCurrencyLakhs(myTeam.team.purseRemainingLakhs)}</strong> · Squad: <strong className="text-white">{mySquadCount}/{tournament.maxSquadSize}</strong> · OS: <strong className="text-white">{myOverseasCount}/{tournament.maxOverseas}</strong>
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 w-full sm:w-auto">
                <button
                  disabled={busy || !canBid}
                  onClick={() => act(`/api/tournaments/${tournament.id}/auction/bid`, { amountLakhs: nextBidLakhs })}
                  className="col-span-2 sm:col-span-1 px-5 py-3 sm:py-2.5 bg-[#0D6E4F] hover:bg-[#11845F] active:scale-[0.98] text-white text-sm font-bold rounded-xl sm:rounded-lg transition-all disabled:opacity-40 whitespace-nowrap"
                >
                  {isLeading
                    ? 'Highest Bidder'
                    : hasPassed
                      ? 'Passed'
                      : `Bid ${formatCurrencyLakhs(nextBidLakhs)}`}
                </button>
                <button
                  disabled={busy || hasPassed || isLeading}
                  onClick={() => act(`/api/tournaments/${tournament.id}/auction/pass`)}
                  className="px-4 py-3 sm:py-2.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 text-sm font-semibold rounded-xl sm:rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
                >
                  Pass
                </button>
                <button
                  onClick={onViewSquad}
                  className="px-4 py-3 sm:py-2.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 text-sm font-medium rounded-xl sm:rounded-lg transition-colors whitespace-nowrap"
                >
                  View Squad
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {error && <div className="p-3.5 rounded-lg bg-red-500/12 border border-red-500/35 text-sm text-red-400">{error}</div>}

      {/* Creator Auction Controls */}
      {isCreator && (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-400">
            Host controls to settle the current hammer, fast-forward unsold/AI lots, or complete the auction once rosters are ready.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={busy || !currentPlayer}
              onClick={() => act(`/api/tournaments/${tournament.id}/auction/hammer`)}
              className="px-3.5 py-2 bg-slate-700/90 hover:bg-slate-600 text-white text-xs font-semibold rounded-lg disabled:opacity-40"
            >
              Hammer / Next Lot
            </button>
            <button
              disabled={busy || !currentPlayer}
              onClick={() => act(`/api/tournaments/${tournament.id}/auction/fast-forward`, { lots: 10 })}
              className="px-3.5 py-2 border border-slate-700 hover:bg-slate-800/80 text-slate-200 text-xs font-semibold rounded-lg disabled:opacity-40"
            >
              Auto-Run 10 Lots
            </button>
            <button
              disabled={busy}
              onClick={() => act(`/api/tournaments/${tournament.id}/auction/complete`)}
              className="px-3.5 py-2 bg-[#B45309] hover:bg-[#92400E] text-white text-xs font-semibold rounded-lg disabled:opacity-40"
            >
              Complete Auction & Start League
            </button>
          </div>
        </div>
      )}

      {/* Purse Board & Bid Feed */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-cyan-500/20 text-sm font-bold text-slate-100">
            Franchise Purses & Squads
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                <tr>
                  <th className="py-2.5 px-4">Franchise</th>
                  <th className="py-2.5 px-3">Controller</th>
                  <th className="py-2.5 px-3 text-right">Players</th>
                  <th className="py-2.5 px-3 text-right">OS</th>
                  <th className="py-2.5 px-4 text-right">Purse Left</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {teams.map((t) => {
                  const sc = squadCounts.find((c) => c.teamId === t.team.id);
                  const passed = state.passedTeamIds.includes(t.team.id);
                  return (
                    <tr key={t.team.id} className={state.currentBidderTeamId === t.team.id ? 'bg-[#0D6E4F]/5' : ''}>
                      <td className="py-2.5 px-4 flex items-center gap-2.5">
                        <FranchiseBadge code={t.franchise.code} primaryColor={t.franchise.primaryColor} textColor={t.franchise.textColor} size="sm" />
                        <span className="font-medium text-slate-100">{t.franchise.shortName}</span>
                        {passed && <span className="text-[11px] text-slate-400">(Passed)</span>}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-400">
                        {t.team.isAi ? 'AI' : t.owner?.displayName ?? 'Human'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{sc?.count ?? 0}/{tournament.maxSquadSize}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{sc?.overseasCount ?? 0}/{tournament.maxOverseas}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-100">
                        {formatCurrencyLakhs(t.team.purseRemainingLakhs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-cyan-500/20 text-sm font-bold text-slate-100">
            Recent Auction Activity
          </div>
          <div className="divide-y divide-cyan-500/15 max-h-[420px] overflow-y-auto">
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

      {/* Auction Pool & Upcoming Lots Viewer */}
      <section className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-cyan-500/20 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPoolTab('upcoming')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                poolTab === 'upcoming' ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
              }`}
            >
              Upcoming Lots ({upcomingPlayers.length})
            </button>
            <button
              type="button"
              onClick={() => setPoolTab('unsold')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                poolTab === 'unsold' ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
              }`}
            >
              Unsold Queue ({unsoldPlayers.length})
            </button>
            <button
              type="button"
              onClick={() => setPoolTab('sold')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                poolTab === 'sold' ? 'bg-slate-700/90 text-white' : 'text-slate-400 hover:bg-slate-600'
              }`}
            >
              Sold Players ({soldLots.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={poolSearch}
              onChange={(e) => setPoolSearch(e.target.value)}
              placeholder="Search player or country..."
              className="px-3 py-1.5 text-xs border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 w-48"
            />
            <select
              value={poolBlock}
              onChange={(e) => setPoolBlock(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-700 rounded-lg bg-[#142038] max-w-[210px]"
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
              className="px-2.5 py-1.5 text-xs border border-slate-700 rounded-lg bg-[#142038]"
            >
              <option value="all">All Roles</option>
              <option value="batter">Batter</option>
              <option value="wicketkeeper">Wicketkeeper</option>
              <option value="all_rounder">All-Rounder</option>
              <option value="bowler">Bowler</option>
            </select>
          </div>
        </div>

        {poolTab === 'upcoming' && blockSummary.length > 0 && (
          <div className="px-5 py-2.5 border-b border-cyan-500/15 bg-[#0F192D]/60 flex items-center gap-2 overflow-x-auto">
            <button
              type="button"
              onClick={() => setPoolBlock('all')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors ${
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
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors ${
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

        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          {poolTab === 'upcoming' && (
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left sticky top-0">
                <tr>
                  <th className="py-2.5 px-4">Lot</th>
                  <th className="py-2.5 px-3">Player</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Country</th>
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
                  filteredUpcoming.map(({ player, lotNumber }) => (
                    <tr key={player.id} className="hover:bg-slate-800/50">
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-400 tabular-nums">#{lotNumber}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-100">{player.name}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-400">{formatRole(player.role)}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-400">
                        {player.country}
                        {player.isOverseas ? ' (OS)' : ''}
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
                  ))
                )}
              </tbody>
            </table>
          )}

          {poolTab === 'unsold' && (
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left sticky top-0">
                <tr>
                  <th className="py-2.5 px-4">Player</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Country</th>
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
                  filteredUnsold.map((player) => (
                    <tr key={player.id} className="hover:bg-slate-800/50">
                      <td className="py-2.5 px-4 font-medium text-slate-100">{player.name}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-400">{formatRole(player.role)}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-400">
                        {player.country}
                        {player.isOverseas ? ' (OS)' : ''}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-100">
                        {player.overallRating}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums text-slate-200">
                        {formatCurrencyLakhs(player.basePriceLakhs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {poolTab === 'sold' && (
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left sticky top-0">
                <tr>
                  <th className="py-2.5 px-4">Player</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Sold To</th>
                  <th className="py-2.5 px-3 text-right">Round</th>
                  <th className="py-2.5 px-4 text-right">Hammer Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {filteredSold.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                      {soldLots.length === 0 ? 'No players sold yet.' : 'No sold players match your filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredSold.map((lot) => {
                    const tm = teams.find((x) => x.team.id === lot.teamId);
                    return (
                      <tr key={lot.id} className="hover:bg-slate-800/50">
                        <td className="py-2.5 px-4 font-medium text-slate-100">{lot.player.name}</td>
                        <td className="py-2.5 px-3 text-xs text-slate-400">{formatRole(lot.player.role)}</td>
                        <td className="py-2.5 px-3">
                          {tm ? (
                            <div className="inline-flex items-center gap-2">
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
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-400">R{lot.round}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums text-emerald-400">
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
