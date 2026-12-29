import { useEffect, useRef, useState } from 'react';
import { Gavel, Users, Volume2, VolumeX } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import { formatCurrencyLakhs, getPlayerCapacity, type PlayerCapacityCategory } from '../lib/format.ts';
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
  const [poolRole, setPoolRole] = useState<'all' | PlayerCapacityCategory>('all');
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
    poolScope = 'full_pool',
    participatingFranchiseCodes = [],
    recentBids,
    currentLotContenders = [],
    squadCounts,
    nextBidLakhs,
    totalInPool,
    upcomingPlayers = [],
    unsoldPlayers = [],
    soldLots = [],
  } = snap;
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

          <div className="mt-4 px-4 py-2 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-xs text-emerald-100 flex flex-wrap items-center gap-2">
            <Users className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>
              <strong>{poolScope === 'human_only_released' ? 'Human-Only Auction Pool:' : 'Active Auction Pool:'}</strong>{' '}
              {poolScope === 'human_only_released'
                ? `Released players from participating teams only (${participatingFranchiseCodes.join(', ')})`
                : `Released players across participating teams${participatingFranchiseCodes.length > 0 ? ` (${participatingFranchiseCodes.join(', ')})` : ''}`}
              {' '}— {totalInPool} player{totalInPool === 1 ? '' : 's'}.
            </span>
          </div>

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
            <div className="pt-6 grid lg:grid-cols-3 gap-6 items-start">
              <div className="lg:col-span-2 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {currentCapacity && (
                    <span className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold uppercase tracking-wide ${currentCapacity.badgeClass}`}>
                      {currentCapacity.label}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[11px] font-semibold text-slate-200">
                    {currentPlayer.isCapped ? 'Capped' : 'Uncapped'} · {currentPlayer.isOverseas ? 'Overseas' : 'Indian'}
                  </span>
                  {currentPlayer.defaultFranchiseCode && (
                    <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[11px] font-medium text-cyan-200">
                      Released by {currentPlayer.defaultFranchiseCode}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-300">
                  {currentPlayer.country} · Base Price {formatCurrencyLakhs(currentPlayer.basePriceLakhs)}
                </p>
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
                  {currentPlayer.name}
                </h2>
                <p className="text-sm text-slate-200">
                  Bat: <strong className="text-white">{currentPlayer.battingStyle}</strong>
                  {' · '}
                  Bowl: <strong className="text-white">{currentPlayer.bowlingStyle && currentPlayer.bowlingStyle !== 'None' ? currentPlayer.bowlingStyle : 'Non-bowler'}</strong>
                </p>

                <div className="pt-2 flex flex-wrap gap-5 sm:gap-6 font-mono tabular-nums text-sm">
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

                {/* Historical Career Snapshot */}
                <div className="pt-2 flex flex-wrap gap-4 text-[11px] font-mono tabular-nums text-slate-300">
                  <span>M: <strong className="text-white">{currentPlayer.historicalMatches}</strong></span>
                  <span>Runs: <strong className="text-emerald-300">{currentPlayer.historicalRuns}</strong></span>
                  <span>SR: <strong className="text-white">{currentPlayer.historicalSr.toFixed(1)}</strong></span>
                  <span>Wkts: <strong className="text-sky-300">{currentPlayer.historicalWickets}</strong></span>
                  <span>Econ: <strong className="text-white">{currentPlayer.historicalEcon > 0 ? currentPlayer.historicalEcon.toFixed(2) : '—'}</strong></span>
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
                        <p className="text-[11px] text-slate-300">
                          {highestBidder.team.isAi ? 'AI Franchise' : highestBidder.owner?.displayName ?? 'Human Owner'}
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

      {/* Auction Table: Franchise Purses, Capacities & Bid Status */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-slate-100">Auction Table — Purses, Capacity &amp; Contenders</span>
            <span className="text-[11px] text-slate-400">BAT · PACE · SPIN · AR · WK</span>
          </div>
          <div className="overflow-x-auto">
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
                  const projectedPurse = leading
                    ? Math.max(0, t.team.purseRemainingLakhs - state.currentBidLakhs)
                    : t.team.purseRemainingLakhs;
                  return (
                    <tr
                      key={t.team.id}
                      className={leading ? 'bg-emerald-500/10' : contender ? 'bg-amber-500/5' : ''}
                    >
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <FranchiseBadge code={t.franchise.code} primaryColor={t.franchise.primaryColor} textColor={t.franchise.textColor} size="sm" />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-100 whitespace-nowrap">{t.franchise.shortName}</p>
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
                        {t.team.isAi ? 'AI' : t.owner?.displayName ?? 'Human'}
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
              <option value="all">All Capacities</option>
              <option value="batter">Batter</option>
              <option value="wicketkeeper">Wicketkeeper</option>
              <option value="all_rounder">All-Rounder (Pace/Spin)</option>
              <option value="pace_bowler">Pace Bowler</option>
              <option value="spinner">Spinner</option>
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
