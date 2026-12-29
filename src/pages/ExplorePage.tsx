import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import { formatStage } from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';
import type { Tournament } from '../types/app.ts';

interface PublicTournament extends Tournament {
  humanCount: number;
  availableHumanSlots: number;
  joined: boolean;
}

export function ExplorePage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { dbUser, openAuthModal } = useAuth();
  const [list, setList] = useState<PublicTournament[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const load = (q = '') => {
    setLoading(true);
    apiJson<{ tournaments: PublicTournament[] }>(
      `/api/tournaments?visibility=public&search=${encodeURIComponent(q)}`,
    )
      .then((res) => setList(res.tournaments))
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load('');
  }, [dbUser]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Explore Public Tournaments</h1>
          <p className="text-sm text-slate-400 mt-1">
            Join open Human-Only or AI-filled IPL seasons with auctions, live trades, and playoffs.
          </p>
        </div>
        <button
          onClick={() => (dbUser ? onNavigate('/create') : openAuthModal())}
          className="w-full sm:w-auto px-4 py-3 sm:py-2 bg-[#0D6E4F] hover:bg-[#09573E] active:scale-[0.98] text-white text-sm font-semibold rounded-xl sm:rounded-lg transition-all whitespace-nowrap self-start"
        >
          Create Tournament
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          load(search);
        }}
        className="flex items-center gap-2 w-full sm:max-w-md"
      >
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tournaments by name..."
            className="w-full pl-9 pr-3 py-2.5 sm:py-2 text-sm bg-[#142038] border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
          />
        </div>
        <button
          type="submit"
          className="px-4 py-2.5 sm:py-2 bg-slate-700/90 hover:bg-slate-600 text-white text-sm font-medium rounded-lg whitespace-nowrap"
        >
          Search
        </button>
      </form>

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 bg-[#142038] border border-cyan-500/20 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-10 text-center">
          <h3 className="text-base font-semibold text-slate-100">No public tournaments found</h3>
          <p className="text-sm text-slate-400 mt-1">Be the first to launch an open IPL season and invite friends to join.</p>
          <button
            onClick={() => (dbUser ? onNavigate('/create') : openAuthModal())}
            className="mt-4 px-4 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg"
          >
            Create Tournament
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {list.map((t) => (
            <div
              key={t.id}
              className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base font-bold text-slate-100">{t.name}</h3>
                  <span className="text-xs font-medium text-emerald-400 whitespace-nowrap shrink-0">
                    {formatStage(t.status)}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Season {t.season} · {t.squadMode === 'mega_auction' ? 'Mega Auction' : 'Official Squads'} · {t.oversPerInnings} overs
                </p>
                {t.description && (
                  <p className="text-sm text-slate-400 mt-3 line-clamp-2">{t.description}</p>
                )}
              </div>

              <div className="pt-4 border-t border-cyan-500/20 flex items-center justify-between gap-3">
                <div className="text-xs text-slate-400 tabular-nums">
                  <strong className="text-slate-100 font-mono">{t.humanCount}/10</strong> humans · {t.availableHumanSlots} open
                </div>
                <button
                  onClick={() => onNavigate(`/tournaments/${t.id}`)}
                  className="px-3.5 py-1.5 bg-slate-700/90 hover:bg-slate-600 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
                >
                  {t.joined ? 'Open Hub' : t.status === 'registration' && t.availableHumanSlots > 0 ? 'View & Join' : 'Spectate'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
