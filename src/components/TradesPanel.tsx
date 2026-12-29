import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeftRight, Lock, RefreshCw, Unlock } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import { formatCurrencyLakhs, formatRole } from '../lib/format.ts';
import { FranchiseBadge } from './FranchiseBadge.tsx';
import type { PlayerTrade, SquadPlayerEntry, TeamWithFranchise, Tournament, TournamentTeam, TradeWindowState } from '../types/app.ts';

interface TradesPanelProps {
  tournament: Tournament;
  teams: TeamWithFranchise[];
  squads: SquadPlayerEntry[];
  myTeam: TournamentTeam | null;
  isHost?: boolean;
  onUpdated: () => void;
}

export function TradesPanel({ tournament, teams, squads, myTeam, isHost = false, onUpdated }: TradesPanelProps) {
  const [trades, setTrades] = useState<PlayerTrade[]>([]);
  const [tradeWindow, setTradeWindow] = useState<TradeWindowState | null>(null);
  const [targetTeamId, setTargetTeamId] = useState<number>(0);
  const [offeredIds, setOfferedIds] = useState<number[]>([]);
  const [requestedIds, setRequestedIds] = useState<number[]>([]);
  const [cashDiffLakhs, setCashDiffLakhs] = useState<number>(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isLeagueOpen = tradeWindow
    ? tradeWindow.open
    : tournament.status === 'league' && !tournament.tradeWindowClosedByHost;
  const canHostToggleWindow =
    isHost && tournament.status === 'league' && !(tradeWindow?.playoffsStarted ?? false);
  const teamMap = new Map(teams.map((t) => [t.team.id, t]));
  const otherTeams = teams.filter((t) => t.team.id !== myTeam?.id);

  useEffect(() => {
    if (!targetTeamId && otherTeams[0]) setTargetTeamId(otherTeams[0].team.id);
  }, [targetTeamId, otherTeams.length]);

  const loadTrades = useCallback(() => {
    apiJson<{ trades: PlayerTrade[]; tradeWindow?: TradeWindowState }>(`/api/tournaments/${tournament.id}/trades`)
      .then((res) => {
        setTrades(res.trades);
        if (res.tradeWindow) setTradeWindow(res.tradeWindow);
      })
      .catch(() => {});
  }, [tournament.id]);

  useEffect(() => {
    loadTrades();
  }, [loadTrades, tournament.status, tournament.tradeWindowClosedByHost]);

  const myPlayers = myTeam ? squads.filter((s) => s.squad.teamId === myTeam.id).map((s) => s.player) : [];
  const targetPlayers = targetTeamId
    ? squads.filter((s) => s.squad.teamId === targetTeamId).map((s) => s.player)
    : [];

  const togglePick = (list: number[], setList: (next: number[]) => void, id: number) => {
    if (list.includes(id)) setList(list.filter((x) => x !== id));
    else if (list.length < 2) setList([...list, id]);
  };

  const handlePropose = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiJson<{ accepted: boolean | null; reason: string }>(`/api/tournaments/${tournament.id}/trades`, {
        method: 'POST',
        body: JSON.stringify({
          toTeamId: targetTeamId,
          offeredPlayerIds: offeredIds,
          requestedPlayerIds: requestedIds,
          cashDiffLakhs,
          message,
        }),
      });
      setOfferedIds([]);
      setRequestedIds([]);
      setCashDiffLakhs(0);
      setMessage('');
      setNotice(
        res.accepted === true
          ? `Trade accepted! ${res.reason}`
          : res.accepted === false
            ? `AI declined the offer: ${res.reason}`
            : 'Trade proposal sent. Waiting for the opposing franchise owner.',
      );
      loadTrades();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send trade proposal.');
    } finally {
      setBusy(false);
    }
  };

  const handleRespond = async (tradeId: number, approve: boolean) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiJson(`/api/trades/${tradeId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ approve }),
      });
      setNotice(approve ? 'Trade completed! Squads updated live.' : 'Trade declined.');
      loadTrades();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to respond to trade.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async (tradeId: number) => {
    setBusy(true);
    setError(null);
    try {
      await apiJson(`/api/trades/${tradeId}/cancel`, { method: 'POST' });
      loadTrades();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel trade.');
    } finally {
      setBusy(false);
    }
  };

  const handleAiTick = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiJson<{ created: number; executed: number }>(`/api/tournaments/${tournament.id}/trades/ai-tick`, {
        method: 'POST',
      });
      setNotice(
        res.created > 0
          ? `AI market active: ${res.created} trade proposal${res.created === 1 ? '' : 's'} generated (${res.executed} completed AI-to-AI).`
          : 'No new AI trade proposals available right now.',
      );
      loadTrades();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh AI trade market.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWindow = async (closed: boolean) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiJson<{ tradeWindow: TradeWindowState }>(`/api/tournaments/${tournament.id}/trades/window`, {
        method: 'POST',
        body: JSON.stringify({ closed }),
      });
      setTradeWindow(res.tradeWindow);
      setNotice(closed ? 'Trade window closed by creator. Pending offers expired.' : 'Trade window reopened — active until creator closes it or playoffs begin.');
      loadTrades();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update trade window.');
    } finally {
      setBusy(false);
    }
  };

  const incomingPending = trades.filter((tr) => tr.status === 'pending' && myTeam && tr.toTeamId === myTeam.id);
  const outgoingPending = trades.filter((tr) => tr.status === 'pending' && myTeam && tr.fromTeamId === myTeam.id);
  const historyTrades = trades.filter((tr) => !incomingPending.includes(tr) && !outgoingPending.includes(tr));

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      <div
        className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
          isLeagueOpen
            ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
            : 'bg-[#0F192D]/85 border-cyan-500/20 text-slate-300'
        }`}
      >
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <ArrowLeftRight className="w-4 h-4 shrink-0" />
          <span>
            {tradeWindow
              ? tradeWindow.reason
              : isLeagueOpen
                ? 'Trade Window is OPEN — swap players until the creator closes trades or playoffs begin.'
                : 'Trade Window is CLOSED.'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isLeagueOpen && myTeam && (
            <button
              type="button"
              disabled={busy}
              onClick={handleAiTick}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#142038] border border-emerald-500/45 hover:bg-emerald-500/20 text-emerald-200 text-xs font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Check AI Trade Offers
            </button>
          )}
          {canHostToggleWindow && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleToggleWindow(!(tradeWindow?.closedByHost ?? false))}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border disabled:opacity-40 whitespace-nowrap transition-colors ${
                tradeWindow?.closedByHost
                  ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-100 hover:bg-cyan-500/30'
                  : 'bg-red-500/15 border-red-400/45 text-red-200 hover:bg-red-500/25'
              }`}
            >
              {tradeWindow?.closedByHost ? (
                <>
                  <Unlock className="w-3.5 h-3.5" />
                  Reopen Trade Window
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  Close Trade Window
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {notice && <div className="p-3 rounded-lg bg-emerald-500/12 border border-emerald-500/35 text-xs text-emerald-200">{notice}</div>}
      {error && <div className="p-3 rounded-lg bg-red-500/12 border border-red-500/35 text-xs text-red-400">{error}</div>}

      {/* Incoming Pending Trade Offers */}
      {incomingPending.length > 0 && (
        <section className="bg-[#142038] border border-amber-500/45 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-amber-500/35 bg-amber-500/12 text-sm font-bold text-amber-200">
            Incoming Trade Offers ({incomingPending.length})
          </div>
          <div className="divide-y divide-cyan-500/15">
            {incomingPending.map((tr) => {
              const from = teamMap.get(tr.fromTeamId);
              return (
                <div key={tr.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      {from && (
                        <FranchiseBadge
                          code={from.franchise.code}
                          primaryColor={from.franchise.primaryColor}
                          textColor={from.franchise.textColor}
                          size="sm"
                        />
                      )}
                      <span className="font-semibold text-slate-100">{from?.franchise.name ?? 'Team'}</span>
                      <span>· {tr.initiatedBy === 'ai' ? 'AI Offer' : 'Human Offer'}</span>
                    </div>
                    <p className="text-sm text-slate-100">
                      Offers <strong>{tr.offeredPlayers.map((p) => `${p.name} (${p.overallRating})`).join(', ')}</strong> for your{' '}
                      <strong>{tr.requestedPlayers.map((p) => `${p.name} (${p.overallRating})`).join(', ')}</strong>
                      {tr.cashDiffLakhs !== 0 && (
                        <span className="text-xs font-mono text-slate-400 ml-1">
                          ({tr.cashDiffLakhs > 0 ? `+${formatCurrencyLakhs(tr.cashDiffLakhs)} to you` : `${formatCurrencyLakhs(Math.abs(tr.cashDiffLakhs))} from you`})
                        </span>
                      )}
                    </p>
                    {tr.message && <p className="text-xs text-slate-400">{tr.message}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy || !isLeagueOpen}
                      onClick={() => handleRespond(tr.id, true)}
                      className="px-4 py-1.5 bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-white text-xs font-semibold rounded-lg disabled:opacity-40 transition-colors"
                    >
                      Accept Trade
                    </button>
                    <button
                      type="button"
                      disabled={busy || !isLeagueOpen}
                      onClick={() => {
                        setTargetTeamId(tr.fromTeamId);
                        setOfferedIds(tr.requestedPlayers.map((p) => p.id));
                        setRequestedIds(tr.offeredPlayers.map((p) => p.id));
                        setCashDiffLakhs(tr.cashDiffLakhs > 0 ? Math.max(0, tr.cashDiffLakhs - 50) : 50);
                        setMessage(`Counter offer to ${from?.franchise.code ?? 'team'}`);
                        setNotice('Offer loaded below — adjust players or purse and hit Send Trade Offer.');
                      }}
                      className="px-3.5 py-1.5 border border-amber-400/50 text-amber-300 hover:bg-amber-500/15 text-xs font-semibold rounded-lg disabled:opacity-40 transition-colors"
                    >
                      Counter
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRespond(tr.id, false)}
                      className="px-4 py-1.5 border border-slate-700 hover:bg-slate-800/80 text-slate-300 text-xs font-semibold rounded-lg disabled:opacity-40 transition-colors"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Propose New Trade Form (League stage only) */}
      {isLeagueOpen && myTeam && (
        <form onSubmit={handlePropose} className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-100">Propose a Live Trade</h3>
              <p className="text-xs text-slate-400">
                Select 1–2 players from your squad and 1–2 players from any other franchise. AI teams evaluate instantly.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-400">Partner Franchise</label>
              <select
                value={targetTeamId}
                onChange={(e) => {
                  setTargetTeamId(Number(e.target.value));
                  setRequestedIds([]);
                }}
                className="px-3 py-1.5 text-xs border border-slate-700 rounded-lg bg-[#142038]"
              >
                {otherTeams.map((ot) => (
                  <option key={ot.team.id} value={ot.team.id}>
                    {ot.franchise.shortName} ({ot.team.isAi ? 'AI' : ot.owner?.displayName ?? 'Human'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-300">Your Players Offered ({offeredIds.length}/2)</p>
              <div className="border border-cyan-500/20 rounded-lg max-h-60 overflow-y-auto divide-y divide-cyan-500/15">
                {myPlayers.map((p) => {
                  const selected = offeredIds.includes(p.id);
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => togglePick(offeredIds, setOfferedIds, p.id)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between ${
                        selected ? 'bg-[#0D6E4F]/10 text-emerald-400 font-semibold' : 'hover:bg-slate-800/80 text-slate-200'
                      }`}
                    >
                      <span>
                        {p.name} · <span className="text-slate-400">{formatRole(p.role)}{p.isOverseas ? ' · OS' : ''}</span>
                      </span>
                      <span className="font-mono tabular-nums">OVR {p.overallRating}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-300">
                Players Requested from {teamMap.get(targetTeamId)?.franchise.code ?? 'Team'} ({requestedIds.length}/2)
              </p>
              <div className="border border-cyan-500/20 rounded-lg max-h-60 overflow-y-auto divide-y divide-cyan-500/15">
                {targetPlayers.map((p) => {
                  const selected = requestedIds.includes(p.id);
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => togglePick(requestedIds, setRequestedIds, p.id)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between ${
                        selected ? 'bg-slate-700/90 text-white font-semibold' : 'hover:bg-slate-800/80 text-slate-200'
                      }`}
                    >
                      <span>
                        {p.name} · <span className={selected ? 'text-slate-300' : 'text-slate-400'}>{formatRole(p.role)}{p.isOverseas ? ' · OS' : ''}</span>
                      </span>
                      <span className="font-mono tabular-nums">OVR {p.overallRating}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-400 whitespace-nowrap">Purse Adjustment (Lakhs)</label>
              <input
                type="number"
                step={50}
                min={-2000}
                max={2000}
                value={cashDiffLakhs}
                onChange={(e) => setCashDiffLakhs(Number(e.target.value))}
                className="w-28 px-2.5 py-1.5 text-xs font-mono border border-slate-700 rounded-lg"
              />
            </div>
            <input
              type="text"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Optional note to franchise owner..."
              className="flex-1 px-3 py-1.5 text-xs border border-slate-700 rounded-lg"
            />
            <button
              type="submit"
              disabled={busy || offeredIds.length === 0 || requestedIds.length === 0}
              className="px-5 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-xs font-semibold rounded-lg disabled:opacity-40 whitespace-nowrap"
            >
              {busy ? 'Submitting...' : 'Send Trade Offer'}
            </button>
          </div>
        </form>
      )}

      {/* Outgoing Pending Offers */}
      {outgoingPending.length > 0 && (
        <section className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-cyan-500/20 text-sm font-bold text-slate-100">
            Your Pending Offers ({outgoingPending.length})
          </div>
          <div className="divide-y divide-cyan-500/15">
            {outgoingPending.map((tr) => {
              const to = teamMap.get(tr.toTeamId);
              return (
                <div key={tr.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="text-slate-100">
                      To <strong>{to?.franchise.shortName ?? 'Team'}</strong>: Offering{' '}
                      <strong>{tr.offeredPlayers.map((p) => p.name).join(', ')}</strong> for{' '}
                      <strong>{tr.requestedPlayers.map((p) => p.name).join(', ')}</strong>
                    </p>
                    <p className="text-slate-400 mt-0.5">Waiting for response...</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleCancel(tr.id)}
                    className="px-3 py-1.5 border border-slate-700 hover:bg-slate-800/80 text-slate-300 font-semibold rounded-lg"
                  >
                    Cancel Offer
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* League Trade Activity Log */}
      <section className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-cyan-500/20 text-sm font-bold text-slate-100">
          League Trade Activity ({historyTrades.length})
        </div>
        {historyTrades.length === 0 ? (
          <p className="p-5 text-xs text-slate-400">No completed or AI-to-AI trades recorded yet.</p>
        ) : (
          <div className="divide-y divide-cyan-500/15">
            {historyTrades.map((tr) => {
              const from = teamMap.get(tr.fromTeamId);
              const to = teamMap.get(tr.toTeamId);
              return (
                <div key={tr.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <p className="text-slate-100">
                      <strong>{from?.franchise.code ?? 'TEAM'}</strong> sent{' '}
                      <strong>{tr.offeredPlayers.map((p) => p.name).join(', ')}</strong> ↔{' '}
                      <strong>{to?.franchise.code ?? 'TEAM'}</strong> sent{' '}
                      <strong>{tr.requestedPlayers.map((p) => p.name).join(', ')}</strong>
                      {tr.initiatedBy === 'ai' && <span className="ml-1.5 text-slate-400">(AI)</span>}
                    </p>
                    {tr.message && <p className="text-slate-400">{tr.message}</p>}
                  </div>
                  <span
                    className={`font-mono font-semibold uppercase ${
                      tr.status === 'accepted'
                        ? 'text-emerald-400'
                        : tr.status === 'rejected'
                          ? 'text-red-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {tr.status}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
