import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import { formatCurrencyLakhs, formatRole } from '../lib/format.ts';
import { FranchiseBadge } from './FranchiseBadge.tsx';
import type { Player, TakeoverReminderState, TeamWithFranchise, Tournament } from '../types/app.ts';

interface RetentionPanelProps {
  tournamentId: number;
  onUpdated: () => void;
}

export function RetentionPanel({ tournamentId, onUpdated }: RetentionPanelProps) {
  const [data, setData] = useState<{
    tournament: Tournament;
    myTeam?: TeamWithFranchise;
    eligiblePlayers: Player[];
    teams: TeamWithFranchise[];
    retained: Array<{ squad: { teamId: number; playerId: number; priceLakhs: number }; player: Player }>;
    takeoverReminders?: TakeoverReminderState[];
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const load = () => {
    apiJson<NonNullable<typeof data>>(`/api/tournaments/${tournamentId}/retention`)
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load retention data.'));
  };

  useEffect(() => {
    load();
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    const poll = window.setInterval(load, 5000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [tournamentId]);

  if (!data) {
    return <div className="p-8 bg-[#142038] border border-cyan-500/20 rounded-xl text-sm text-slate-400">Loading retention room...</div>;
  }

  const { tournament, myTeam, eligiblePlayers, teams, retained } = data;
  const maxSlots = tournament.maxRetentions;
  const slabs = tournament.retentionCostLakhs;

  const toggle = (pid: number) => {
    if (myTeam?.team.retentionConfirmed) return;
    if (selectedIds.includes(pid)) {
      setSelectedIds(selectedIds.filter((id) => id !== pid));
    } else if (selectedIds.length < maxSlots) {
      setSelectedIds([...selectedIds, pid]);
    }
  };

  const totalCost = selectedIds.reduce((sum, _, idx) => sum + (slabs[idx] ?? slabs[slabs.length - 1] ?? 400), 0);
  const remainingPurse = tournament.totalPurseLakhs - totalCost;

  const handleConfirm = async () => {
    setError(null);
    setBusy(true);
    try {
      await apiJson(`/api/tournaments/${tournamentId}/retention`, {
        method: 'POST',
        body: JSON.stringify({ playerIds: selectedIds }),
      });
      load();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to confirm retentions.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-100">Pre-Auction Player Retention</h2>
          <p className="text-sm text-slate-400 mt-1">
            Retain up to {maxSlots} players from your franchise. Retained players are removed from the Mega Auction pool and deducted from your {formatCurrencyLakhs(tournament.totalPurseLakhs)} purse.
          </p>
        </div>
        {myTeam && (
          <div className="flex flex-wrap items-center gap-6 shrink-0 font-mono tabular-nums text-sm">
            <div>
              <p className="text-[11px] font-sans text-slate-400">Selected</p>
              <p className="font-bold text-slate-100">{selectedIds.length} / {maxSlots}</p>
            </div>
            <div>
              <p className="text-[11px] font-sans text-slate-400">Retention Cost</p>
              <p className="font-bold text-slate-100">{formatCurrencyLakhs(totalCost)}</p>
            </div>
            <div>
              <p className="text-[11px] font-sans text-slate-400">Purse Left</p>
              <p className="font-bold text-emerald-400">{formatCurrencyLakhs(myTeam.team.retentionConfirmed ? myTeam.team.purseRemainingLakhs : remainingPurse)}</p>
            </div>
          </div>
        )}
      </div>

      {error && <div className="p-3.5 rounded-lg bg-red-500/12 border border-red-500/35 text-sm text-red-400">{error}</div>}

      {/* Pure In-Web 20s Reminder before AI takes over Retention ONLY */}
      {(() => {
        const reminders = data.takeoverReminders ?? [];
        if (reminders.length === 0) return null;
        return (
          <div className="space-y-2">
            {reminders.map((r) => {
              const secsLeft = Math.max(0, Math.ceil((r.takeoverAt - nowMs) / 1000));
              const isMine = myTeam?.team.id === r.teamId;
              return (
                <div
                  key={r.key}
                  className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-400/40 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100"
                >
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>
                      <span className="font-bold text-amber-200">{r.franchiseCode}:</span>{' '}
                      {r.status === 'warning'
                        ? `In-web reminder active — AI takes over retention in ${secsLeft}s if owner doesn't respond (Retention only, not matches).`
                        : '20s elapsed with no response — AI is taking over retention lock.'}
                    </span>
                  </div>
                  {isMine && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiJson(`/api/tournaments/${tournamentId}/retention/respond`, { method: 'POST' });
                        load();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                    >
                      I&apos;m Here — Cancel AI
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* Franchise Retention Status Row */}
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
        <h3 className="text-sm font-semibold text-slate-100 mb-3">All Franchises Status</h3>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {teams.map((t) => {
            const count = retained.filter((r) => r.squad.teamId === t.team.id).length;
            const rem = (data.takeoverReminders ?? []).find((r) => r.teamId === t.team.id);
            const secsLeft = rem ? Math.max(0, Math.ceil((rem.takeoverAt - nowMs) / 1000)) : 0;
            return (
              <div key={t.team.id} className="p-3 rounded-lg border border-cyan-500/20 flex items-center gap-2.5">
                <FranchiseBadge code={t.franchise.code} primaryColor={t.franchise.primaryColor} textColor={t.franchise.textColor} size="sm" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-100 truncate">{t.franchise.code} {t.team.isAi ? '(AI)' : ''}</p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {t.team.retentionConfirmed
                      ? `Locked · ${count} kept`
                      : rem
                        ? `Alert sent · ${secsLeft}s`
                        : 'Pending'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Human Owner Selection Table */}
      {myTeam ? (
        myTeam.team.retentionConfirmed ? (
          <div className="bg-[#142038] border border-emerald-500/35 rounded-xl p-6">
            <h3 className="text-base font-bold text-slate-100">Your retentions are locked</h3>
            <p className="text-sm text-slate-400 mt-1">
              Waiting for any remaining human franchise owners to confirm before the randomized Mega Auction begins automatically.
            </p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {retained
                .filter((r) => r.squad.teamId === myTeam.team.id)
                .map((r) => (
                  <div key={r.player.id} className="flex items-center justify-between p-3 rounded-lg bg-[#0F192D]/85 border border-cyan-500/20 text-sm">
                    <span className="font-medium text-slate-100">{r.player.name}</span>
                    <span className="font-mono text-xs text-slate-300">{formatCurrencyLakhs(r.squad.priceLakhs)}</span>
                  </div>
                ))}
            </div>
          </div>
        ) : (
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-500/20 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-100">{myTeam.franchise.name} — Eligible Roster</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Slot costs: {slabs.slice(0, maxSlots).map((s) => formatCurrencyLakhs(s)).join(' · ')}
                </p>
              </div>
              <button
                onClick={handleConfirm}
                disabled={busy}
                className="px-5 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {busy ? 'Locking...' : `Confirm ${selectedIds.length} Retentions`}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs font-semibold text-slate-400 text-left">
                  <tr>
                    <th className="py-3 px-4 w-12">Keep</th>
                    <th className="py-3 px-3">Player</th>
                    <th className="py-3 px-3">Role</th>
                    <th className="py-3 px-3">Country</th>
                    <th className="py-3 px-3 text-right">OVR</th>
                    <th className="py-3 px-4 text-right">Slot Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cyan-500/15">
                  {eligiblePlayers.map((p) => {
                    const idx = selectedIds.indexOf(p.id);
                    const isSelected = idx !== -1;
                    const priceIfSelected = isSelected
                      ? slabs[idx] ?? slabs[slabs.length - 1] ?? 400
                      : selectedIds.length < maxSlots
                        ? slabs[selectedIds.length] ?? slabs[slabs.length - 1] ?? 400
                        : null;
                    return (
                      <tr
                        key={p.id}
                        onClick={() => toggle(p.id)}
                        className={`cursor-pointer transition-colors ${isSelected ? 'bg-[#0D6E4F]/5' : 'hover:bg-slate-800/80'}`}
                      >
                        <td className="py-2.5 px-4">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            readOnly
                            className="rounded border-slate-700 text-emerald-400"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-100">{p.name}</td>
                        <td className="py-2.5 px-3 text-xs text-slate-400">{formatRole(p.role)}</td>
                        <td className="py-2.5 px-3 text-xs text-slate-400">{p.country}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">{p.overallRating}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-slate-300">
                          {priceIfSelected !== null ? formatCurrencyLakhs(priceIfSelected) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-6 text-sm text-slate-400">
          Franchise owners are locking their retentions before the Mega Auction begins.
        </div>
      )}
    </div>
  );
}
