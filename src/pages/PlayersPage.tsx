import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import { formatCurrencyLakhs, getPlayerCapacity } from '../lib/format.ts';
import type { Player } from '../types/app.ts';

export function PlayersPage() {
  const [players, setPlayers] = useState<Player[]>([]);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [overseas, setOverseas] = useState('');
  const [franchise, setFranchise] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (role) params.set('role', role);
    if (overseas) params.set('overseas', overseas);
    if (franchise) params.set('franchise', franchise);
    apiJson<{ players: Player[] }>(`/api/players?${params.toString()}`)
      .then((res) => setPlayers(res.players))
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
  }, [search, role, overseas, franchise]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">IPL Player Database</h1>
        <p className="text-sm text-slate-400 mt-1">
          Reference simulation profiles across all ten franchises. Live tournament statistics are tracked separately inside each tournament.
        </p>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3">
        <div className="relative col-span-2 sm:flex-1 sm:min-w-[220px] sm:max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search player or country..."
            className="w-full pl-9 pr-3 py-2.5 sm:py-2 text-sm bg-[#142038] border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
          />
        </div>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value)}
          className="px-3 py-2.5 sm:py-2 text-sm bg-[#142038] border border-slate-700 rounded-lg"
        >
          <option value="">All Roles</option>
          <option value="batter">Batter</option>
          <option value="bowler">Bowler</option>
          <option value="all_rounder">All-rounder</option>
          <option value="wicketkeeper">Wicketkeeper</option>
        </select>
        <select
          value={overseas}
          onChange={(e) => setOverseas(e.target.value)}
          className="px-3 py-2.5 sm:py-2 text-sm bg-[#142038] border border-slate-700 rounded-lg"
        >
          <option value="">Domestic & Overseas</option>
          <option value="false">Indian (Domestic)</option>
          <option value="true">Overseas</option>
        </select>
        <select
          value={franchise}
          onChange={(e) => setFranchise(e.target.value)}
          className="col-span-2 sm:col-span-1 px-3 py-2.5 sm:py-2 text-sm bg-[#142038] border border-slate-700 rounded-lg"
        >
          <option value="">All Franchises</option>
          {['CSK', 'MI', 'RCB', 'KKR', 'RR', 'SRH', 'DC', 'PBKS', 'GT', 'LSG'].map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-cyan-500/20 bg-[#0F192D]/85 text-left text-xs font-semibold text-slate-400">
                <th className="py-3 px-4">Player</th>
                <th className="py-3 px-3">Team</th>
                <th className="py-3 px-3">Role</th>
                <th className="py-3 px-3">Origin</th>
                <th className="py-3 px-3 text-right">OVR</th>
                <th className="py-3 px-3 text-right">BAT</th>
                <th className="py-3 px-3 text-right">BOWL</th>
                <th className="py-3 px-3 text-right">FLD</th>
                <th className="py-3 px-4 text-right">Base Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cyan-500/15">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    Loading player catalog...
                  </td>
                </tr>
              ) : players.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    No players match your filters.
                  </td>
                </tr>
              ) : (
                players.map((p) => {
                  const cap = getPlayerCapacity(p);
                  return (
                    <tr key={p.id} className="hover:bg-slate-800/50 transition-colors">
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-slate-100 whitespace-nowrap">{p.name}</p>
                        <p className="text-xs text-slate-400 whitespace-nowrap">
                          {p.battingStyle} · {p.bowlingStyle}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-300">{p.defaultFranchiseCode}</td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${cap.badgeClass}`}>
                          {cap.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-400 whitespace-nowrap">
                        {p.country} {p.isOverseas ? '(OS)' : ''}
                      </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-100">
                      {p.overallRating}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">{p.battingRating}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">{p.bowlingRating}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">{p.fieldingRating}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                      {formatCurrencyLakhs(p.basePriceLakhs)}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
