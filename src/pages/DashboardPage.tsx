import { useEffect, useState } from 'react';
import { ArrowRight, Plus, Trophy } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiJson } from '../lib/firebase.ts';
import { formatStage } from '../lib/format.ts';
import { FranchiseBadge } from '../components/FranchiseBadge.tsx';
import type { Franchise, MatchRow, Tournament, TournamentTeam } from '../types/app.ts';

const HERO_IMG = '/src/assets/images/stadium_hero_banner_1798386217538.jpg';
const TROPHY_IMG = '/src/assets/images/championship_trophy_spot_1798386219518.jpg';

interface DashboardTournament {
  tournament: Tournament;
  team: TournamentTeam;
  franchise: Franchise;
  humanCount: number;
  aiCount: number;
  pointsPosition: number;
  nextMatch: MatchRow | null;
}

interface InvitationItem {
  invite: { id: number; tournamentId: number; invitedEmail: string; status: string };
  tournament: Tournament;
  inviterName: string;
}

interface DashboardPageProps {
  onNavigate: (path: string) => void;
  onlyMine?: boolean;
}

export function DashboardPage({ onNavigate, onlyMine = false }: DashboardPageProps) {
  const { dbUser, openAuthModal } = useAuth();
  const [myTournaments, setMyTournaments] = useState<DashboardTournament[]>([]);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'active' | 'upcoming' | 'completed'>('all');

  useEffect(() => {
    if (!dbUser) {
      setMyTournaments([]);
      setInvitations([]);
      return;
    }
    setLoading(true);
    apiJson<{ myTournaments: DashboardTournament[]; invitations: InvitationItem[] }>('/api/dashboard')
      .then((res) => {
        setMyTournaments(res.myTournaments);
        setInvitations(res.invitations);
      })
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
  }, [dbUser]);

  const handleCodeLookup = async () => {
    setInviteError(null);
    if (!dbUser) {
      openAuthModal();
      return;
    }
    const raw = inviteCode.trim();
    if (!raw) return;
    // Allow pasting either a raw invite code (PP-XXXXXX) or the full share link containing ?code=...
    let extracted = raw;
    try {
      if (raw.includes('code=')) {
        const match = raw.match(/[?&]code=([^&#]+)/i);
        if (match?.[1]) extracted = decodeURIComponent(match[1]);
      }
    } catch {
      extracted = raw;
    }
    const clean = extracted.trim().toUpperCase();
    if (!clean) return;
    try {
      const res = await apiJson<{ tournament: Tournament }>(`/api/tournaments/by-code/${encodeURIComponent(clean)}`);
      onNavigate(`/tournaments/${res.tournament.id}?code=${encodeURIComponent(clean)}`);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Tournament not found.');
    }
  };

  const filtered = myTournaments.filter((row) => {
    const s = row.tournament.status;
    if (filterTab === 'active') return ['retention', 'auction', 'league', 'playoffs'].includes(s);
    if (filterTab === 'upcoming') return ['registration', 'review'].includes(s);
    if (filterTab === 'completed') return s === 'completed';
    return true;
  });

  const activeCount = myTournaments.filter((r) => ['retention', 'auction', 'league', 'playoffs'].includes(r.tournament.status)).length;
  const winsTotal = myTournaments.reduce((sum, r) => sum + r.team.won, 0);
  const championships = myTournaments.filter((r) => r.tournament.championTeamId === r.team.id).length;

  return (
    <div className="space-y-8">
      {/* Hero Banner */}
      {!onlyMine && (
        <section className="relative rounded-2xl overflow-hidden bg-[#081526] border border-emerald-400/30 shadow-[0_18px_48px_-16px_rgba(16,185,129,0.28)] min-h-[270px] sm:min-h-[320px] flex items-end">
          <img
            src={HERO_IMG}
            alt="Floodlit cricket stadium at dusk"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover object-center opacity-95"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#06121f]/90 via-[#081d2c]/45 to-[#06121f]/20" />
          <div className="relative z-10 w-full p-5 sm:p-8 lg:p-10 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5 sm:gap-6 bg-gradient-to-t from-[#061422]/85 via-[#07201c]/35 to-transparent">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold text-emerald-300 tracking-wide drop-shadow">
                Multiplayer IPL Franchise Simulator
              </p>
              <h1 className="mt-1.5 text-2xl sm:text-4xl font-bold text-white leading-tight [text-wrap:balance] drop-shadow-md">
                Draft your squad, command the auction, and win the playoffs.
              </h1>
              <p className="mt-2 text-xs sm:text-base text-slate-200 max-w-xl drop-shadow">
                Compete in Human-Only or AI-filled IPL leagues with block-wise Mega Auctions, strategic trades, live ball-by-ball simulation, and voice commentary.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3 shrink-0 w-full sm:w-auto">
              <button
                onClick={() => (dbUser ? onNavigate('/create') : openAuthModal())}
                className="inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-3 sm:py-2.5 bg-[#0D6E4F] hover:bg-[#11845F] active:scale-[0.98] text-white text-xs sm:text-sm font-bold rounded-xl sm:rounded-lg transition-all whitespace-nowrap shadow-lg"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Create League</span>
              </button>
              <button
                onClick={() => onNavigate('/explore')}
                className="inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-3 sm:py-2.5 bg-slate-950/65 hover:bg-slate-900/80 active:scale-[0.98] backdrop-blur-sm text-white border border-white/25 text-xs sm:text-sm font-semibold rounded-xl sm:rounded-lg transition-all whitespace-nowrap"
              >
                <span>Explore</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Key Metrics Strip (Authenticated) */}
      {dbUser && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-400">Joined Tournaments</p>
            <p className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-100">{myTournaments.length}</p>
          </div>
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-400">Active Seasons</p>
            <p className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-100">{activeCount}</p>
          </div>
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-400">Career Match Wins</p>
            <p className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-100">{winsTotal}</p>
          </div>
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-400">Championships</p>
            <p className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-100">{championships}</p>
          </div>
        </div>
      )}

      {/* Join by Invite Code Bar */}
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Have a private tournament code?</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Enter your friend’s invite code (for example, PP-A1B2C3) to claim an available franchise.
            <span className="ml-1.5 text-cyan-300/90">· App by <strong className="font-semibold text-cyan-200">Pramod Kallihal</strong></span>
          </p>
          {inviteError && <p className="text-xs text-red-400 mt-1.5">{inviteError}</p>}
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
          <input
            type="text"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            placeholder="PP-XXXXXX"
            className="flex-1 sm:flex-none sm:w-44 px-3 py-2.5 sm:py-2 text-sm font-mono uppercase bg-[#0F192D] border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
          />
          <button
            onClick={handleCodeLookup}
            className="px-4 py-2.5 sm:py-2 bg-slate-700/90 hover:bg-slate-600 active:scale-[0.98] text-white text-sm font-semibold rounded-lg transition-all whitespace-nowrap"
          >
            Join League
          </button>
        </div>
      </div>

      {/* Pending Invitations */}
      {invitations.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-100">Pending Invitations</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {invitations.map((item) => (
              <div key={item.invite.id} className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-100">{item.tournament.name}</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Invited by {item.inviterName} · Season {item.tournament.season} · {item.tournament.inviteCode}
                  </p>
                </div>
                <button
                  onClick={() => onNavigate(`/tournaments/${item.tournament.id}?code=${encodeURIComponent(item.tournament.inviteCode)}`)}
                  className="px-4 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                >
                  Open Invite
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* My Tournaments List */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-slate-100">My Tournaments</h2>
          {myTournaments.length > 0 && (
            <div className="inline-flex items-center gap-1 p-1 bg-[#101A2E]/90 border border-cyan-500/20 rounded-lg self-start max-w-full overflow-x-auto no-scrollbar">
              {(['all', 'active', 'upcoming', 'completed'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setFilterTab(tab)}
                  className={`px-3 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap shrink-0 ${
                    filterTab === tab ? 'bg-cyan-500/20 text-cyan-100 border border-cyan-400/35' : 'text-slate-400 hover:text-white border border-transparent'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          )}
        </div>

        {!dbUser ? (
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden grid md:grid-cols-2 items-stretch">
            <div className="p-8 flex flex-col justify-center">
              <h3 className="text-xl font-bold text-slate-100">Start your first IPL franchise career</h3>
              <p className="text-sm text-slate-400 mt-2 leading-relaxed">
                Sign in with Google or email to create public or private tournaments, invite up to nine friends, configure retention rules, and compete through the Mega Auction and Playoffs.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  onClick={openAuthModal}
                  className="px-5 py-2.5 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  Sign In to Play
                </button>
                <button
                  onClick={() => onNavigate('/players')}
                  className="px-5 py-2.5 border border-slate-700 hover:bg-slate-800/80 text-slate-200 text-sm font-semibold rounded-lg transition-colors"
                >
                  Browse 170 Players
                </button>
              </div>
            </div>
            <div className="relative min-h-[220px] bg-[#111C33]">
              <img
                src={TROPHY_IMG}
                alt="Championship cricket trophy on slate plinth"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        ) : loading ? (
          <div className="grid gap-4 md:grid-cols-2">
            {[1, 2].map((i) => (
              <div key={i} className="h-44 bg-[#142038] border border-cyan-500/20 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-10 text-center">
            <Trophy className="w-8 h-8 text-slate-400 mx-auto" />
            <h3 className="mt-3 text-base font-semibold text-slate-100">No tournaments in this view</h3>
            <p className="mt-1 text-sm text-slate-400">Create your own IPL season or join an open public league in Explore.</p>
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                onClick={() => onNavigate('/create')}
                className="px-4 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg"
              >
                Create Tournament
              </button>
              <button
                onClick={() => onNavigate('/explore')}
                className="px-4 py-2 border border-slate-700 hover:bg-slate-800/80 text-slate-200 text-sm font-semibold rounded-lg"
              >
                Explore Public Leagues
              </button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {filtered.map(({ tournament, franchise, humanCount, aiCount, pointsPosition, nextMatch }) => (
              <div
                key={tournament.id}
                onClick={() => onNavigate(`/tournaments/${tournament.id}`)}
                className="bg-[#142038] border border-cyan-500/20 hover:border-slate-700 rounded-xl p-6 cursor-pointer transition-colors flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <FranchiseBadge
                      code={franchise.code}
                      primaryColor={franchise.primaryColor}
                      textColor={franchise.textColor}
                    />
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-slate-100 truncate">{tournament.name}</h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {franchise.name} · Season {tournament.season}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-emerald-400 whitespace-nowrap shrink-0">
                    {formatStage(tournament.status)}
                  </span>
                </div>

                <div className="pt-4 border-t border-cyan-500/20 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
                  <div className="flex items-center gap-3 tabular-nums">
                    <span>Rank <strong className="text-slate-100 font-mono">#{pointsPosition}</strong></span>
                    <span aria-hidden="true">·</span>
                    <span>{humanCount} Human / {aiCount} AI</span>
                    <span aria-hidden="true">·</span>
                    <span>{tournament.visibility === 'private' ? 'Private' : 'Public'}</span>
                  </div>
                  {nextMatch ? (
                    <span className="text-slate-200 font-medium">
                      Next: Match {nextMatch.matchNumber}
                    </span>
                  ) : (
                    <span className="text-slate-400">{formatStage(tournament.status)}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
