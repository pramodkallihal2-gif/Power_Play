import { useState } from 'react';
import { formatCurrencyLakhs, formatRole } from '../lib/format.ts';
import { FranchiseBadge } from './FranchiseBadge.tsx';
import type { SquadPlayerEntry, TeamWithFranchise } from '../types/app.ts';

interface SquadsPanelProps {
  teams: TeamWithFranchise[];
  squads: SquadPlayerEntry[];
  defaultTeamId?: number;
}

export function SquadsPanel({ teams, squads, defaultTeamId }: SquadsPanelProps) {
  const [selectedTeamId, setSelectedTeamId] = useState<number>(defaultTeamId ?? teams[0]?.team.id ?? 0);
  const [roleFilter, setRoleFilter] = useState('');
  const [originFilter, setOriginFilter] = useState('');

  const activeTeam = teams.find((t) => t.team.id === selectedTeamId) ?? teams[0];
  const teamPlayers = squads
    .filter((s) => s.squad.teamId === activeTeam?.team.id)
    .filter((s) => (!roleFilter ? true : s.player.role === roleFilter))
    .filter((s) =>
      originFilter === 'overseas'
        ? s.player.isOverseas
        : originFilter === 'domestic'
          ? !s.player.isOverseas
          : true,
    )
    .sort((a, b) => b.player.overallRating - a.player.overallRating);

  const allInTeam = squads.filter((s) => s.squad.teamId === activeTeam?.team.id);
  const overseasCount = allInTeam.filter((s) => s.player.isOverseas).length;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {teams.map((t) => (
          <button
            key={t.team.id}
            onClick={() => setSelectedTeamId(t.team.id)}
            className={`inline-flex items-center gap-2 px-3 min-h-[38px] rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTeam?.team.id === t.team.id
                ? 'bg-slate-700/90 text-white border-emerald-500/60'
                : 'bg-[#142038] text-slate-300 border-cyan-500/20 hover:border-slate-700'
            }`}
          >
            <span>{t.franchise.code}</span>
            {t.team.isAi && <span className="opacity-70 font-normal">AI</span>}
          </button>
        ))}
      </div>

      {activeTeam && (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-cyan-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3">
              <FranchiseBadge
                code={activeTeam.franchise.code}
                primaryColor={activeTeam.franchise.primaryColor}
                textColor={activeTeam.franchise.textColor}
              />
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-bold text-slate-100 truncate">{activeTeam.franchise.name}</h3>
                <p className="text-[11px] sm:text-xs text-slate-400 tabular-nums">
                  {activeTeam.team.isAi ? 'AI Franchise' : activeTeam.owner?.displayName ?? 'Human Owner'} · {allInTeam.length} players ({overseasCount} OS) · Purse {formatCurrencyLakhs(activeTeam.team.purseRemainingLakhs)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex items-center gap-2">
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="px-3 min-h-[38px] text-xs bg-[#142038] border border-slate-700 rounded-lg text-slate-100 w-full"
              >
                <option value="">All Roles</option>
                <option value="batter">Batters</option>
                <option value="bowler">Bowlers</option>
                <option value="all_rounder">All-rounders</option>
                <option value="wicketkeeper">Wicketkeepers</option>
              </select>
              <select
                value={originFilter}
                onChange={(e) => setOriginFilter(e.target.value)}
                className="px-3 min-h-[38px] text-xs bg-[#142038] border border-slate-700 rounded-lg text-slate-100 w-full"
              >
                <option value="">All Origins</option>
                <option value="domestic">Domestic</option>
                <option value="overseas">Overseas</option>
              </select>
            </div>
          </div>

          {/* Mobile Player Cards */}
          <div className="md:hidden divide-y divide-cyan-500/15">
            {teamPlayers.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">
                No players acquired matching this filter yet.
              </p>
            ) : (
              teamPlayers.map(({ squad, player }) => (
                <div key={squad.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100 truncate">
                      {player.name}
                      {player.isOverseas && <span className="ml-1.5 text-[10px] font-bold text-amber-300">OS</span>}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5 capitalize">
                      {formatRole(player.role)} · {player.country} · {squad.acquisitionType}
                    </p>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="text-xs font-bold text-emerald-300">{formatCurrencyLakhs(squad.priceLakhs)}</p>
                    <p className="text-[10px] text-slate-400">OVR {player.overallRating} · {player.battingRating}/{player.bowlingRating}</p>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs font-semibold text-slate-400 text-left">
                <tr>
                  <th className="py-2.5 px-4">Player</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Origin</th>
                  <th className="py-2.5 px-2 text-right">OVR</th>
                  <th className="py-2.5 px-2 text-right">BAT</th>
                  <th className="py-2.5 px-2 text-right">BOWL</th>
                  <th className="py-2.5 px-2 text-right">FLD</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-4 text-right">Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/15">
                {teamPlayers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-xs text-slate-400">
                      No players acquired matching this filter yet.
                    </td>
                  </tr>
                ) : (
                  teamPlayers.map(({ squad, player }) => (
                    <tr key={squad.id} className="hover:bg-slate-800/50">
                      <td className="py-2.5 px-4 font-medium text-slate-100">{player.name}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-400">{formatRole(player.role)}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-400">
                        {player.country} {player.isOverseas ? '(OS)' : ''}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">{player.overallRating}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{player.battingRating}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{player.bowlingRating}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{player.fieldingRating}</td>
                      <td className="py-2.5 px-3 text-xs capitalize text-slate-400">{squad.acquisitionType}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                        {formatCurrencyLakhs(squad.priceLakhs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
