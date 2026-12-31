import { useEffect, useState, type FormEvent } from 'react';
import { Download, FileText } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiJson, authFetch } from '../lib/firebase.ts';
import { CustomAudioManager } from '../components/CustomAudioManager.tsx';
import type { ChampionshipAwards, Tournament } from '../types/app.ts';

export function ProfilePage() {
  const { dbUser, refreshUser, openAuthModal } = useAuth();
  const [displayName, setDisplayName] = useState(dbUser?.displayName ?? '');
  const [username, setUsername] = useState(dbUser?.username ?? '');
  const [bio, setBio] = useState(dbUser?.bio ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (dbUser) {
      setDisplayName(dbUser.displayName);
      setUsername(dbUser.username);
      setBio(dbUser.bio);
    }
  }, [dbUser]);

  if (!dbUser) {
    return (
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-8 text-center max-w-md mx-auto">
        <p className="text-sm text-slate-400">Sign in to view and manage your manager profile.</p>
        <button onClick={openAuthModal} className="mt-4 px-4 py-2 bg-[#0D6E4F] text-white text-sm font-semibold rounded-lg">
          Sign In
        </button>
      </div>
    );
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      await apiJson('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ displayName, username, bio }),
      });
      await refreshUser();
      setMsg('Profile updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="max-w-xl bg-[#142038] border border-cyan-500/20 rounded-xl p-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-100">Manager Profile</h1>
        <p className="text-xs text-slate-400 mt-1">{dbUser.email} · Role: {dbUser.role}</p>
      </div>
      {msg && <div className="p-3 bg-emerald-500/12 border border-emerald-500/35 rounded-lg text-xs text-emerald-300">{msg}</div>}
      {error && <div className="p-3 bg-red-500/12 border border-red-500/35 rounded-lg text-xs text-red-400">{error}</div>}
      <div>
        <label className="block text-xs font-medium text-slate-300 mb-1">Display Name</label>
        <input
          type="text"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-300 mb-1">Username</label>
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="w-full px-3 py-2 text-sm font-mono border border-slate-700 rounded-lg"
        />
      </div>
      <div className="p-4 rounded-xl bg-[#0F192D]/80 border border-cyan-500/20 space-y-1.5">
        <p className="text-xs font-bold text-cyan-200 uppercase tracking-wide">
          In-Web 20s Reminder (Retention &amp; Auction Only)
        </p>
        <p className="text-[11px] text-slate-400">
          When you are away during <strong>Retention</strong> or <strong>Auction</strong>, the app displays a live <strong>20-second in-web reminder</strong> before AI temporarily steps in. No external messaging API is used, and live matches are never auto-taken over.
        </p>
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-300 mb-1">Bio</label>
        <textarea
          rows={3}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg"
        />
      </div>
      <button
        type="submit"
        disabled={busy}
        className="px-5 py-2 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg"
      >
        {busy ? 'Saving...' : 'Save Changes'}
      </button>
    </form>
  );
}

export function SettingsPage() {
  const { dbUser, signOutUser, openAuthModal } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportStatus, setReportStatus] = useState<string | null>(null);

  if (!dbUser) {
    return (
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-8 text-center max-w-md mx-auto">
        <p className="text-sm text-slate-400">Sign in to manage account settings.</p>
        <button onClick={openAuthModal} className="mt-4 px-4 py-2 bg-[#0D6E4F] text-white text-sm font-semibold rounded-lg">
          Sign In
        </button>
      </div>
    );
  }

  const isAdmin = dbUser.role === 'admin';

  const submitReport = async (e: FormEvent) => {
    e.preventDefault();
    setReportStatus(null);
    try {
      await apiJson('/api/reports', {
        method: 'POST',
        body: JSON.stringify({ reason: reportReason }),
      });
      setReportReason('');
      setReportStatus('Report submitted to platform administrators.');
    } catch (err) {
      setReportStatus(err instanceof Error ? err.message : 'Unable to submit report.');
    }
  };

  const handleDelete = async () => {
    await apiJson('/api/me', { method: 'DELETE' });
    await signOutUser();
  };

  return (
    <div className="max-w-xl space-y-6">
      <CustomAudioManager isAdmin={isAdmin} variant="settings" />

      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-6 space-y-4">
        <h2 className="text-lg font-bold text-slate-100">Submit a Moderation Report</h2>
        <form onSubmit={submitReport} className="space-y-3">
          <textarea
            rows={3}
            required
            minLength={5}
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            placeholder="Describe any issue, bug, or fair-play concern..."
            className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg"
          />
          <button type="submit" className="px-4 py-2 bg-slate-700/90 text-white text-xs font-semibold rounded-lg">
            Send Report
          </button>
          {reportStatus && <p className="text-xs text-slate-400">{reportStatus}</p>}
        </form>
      </div>

      <div className="bg-[#142038] border border-red-500/35 rounded-xl p-6 space-y-3">
        <h2 className="text-base font-bold text-red-400">Account Deletion</h2>
        <p className="text-xs text-slate-400">
          Deleting your profile anonymizes your account and transfers any active franchises to AI management so ongoing tournaments are not disrupted.
        </p>
        {!confirmDelete ? (
          <button
            onClick={() => setConfirmDelete(true)}
            className="px-4 py-2 border border-red-500/45 text-red-400 hover:bg-red-500/15 text-xs font-semibold rounded-lg"
          >
            Delete My Account
          </button>
        ) : (
          <div className="flex items-center gap-3">
            <button
              onClick={handleDelete}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg"
            >
              Confirm Deletion
            </button>
            <button
              onClick={() => setConfirmDelete(false)}
              className="px-4 py-2 border border-slate-700 text-slate-300 text-xs font-medium rounded-lg"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function StatisticsHubPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [tournaments, setTournaments] = useState<Array<{ tournament: Tournament }>>([]);
  const [selectedTid, setSelectedTid] = useState<number>(0);
  const [stats, setStats] = useState<{
    batting: Array<{ playerId: number; playerName: string; franchiseCode: string; matches: number; runs: number; ballsFaced: number; strikeRate: number; fours: number; sixes: number }>;
    bowling: Array<{ playerId: number; playerName: string; franchiseCode: string; matches: number; wickets: number; ballsBowled: number; runsConceded: number; economy: number }>;
    awards?: ChampionshipAwards;
  }>({ batting: [], bowling: [] });

  useEffect(() => {
    apiJson<{ myTournaments: Array<{ tournament: Tournament }> }>('/api/dashboard')
      .then((res) => {
        setTournaments(res.myTournaments);
        if (res.myTournaments[0]) setSelectedTid(res.myTournaments[0].tournament.id);
      })
      .catch(() => {
        apiJson<{ tournaments: Tournament[] }>('/api/tournaments?visibility=public')
          .then((r) => {
            setTournaments(r.tournaments.map((t) => ({ tournament: t })));
            if (r.tournaments[0]) setSelectedTid(r.tournaments[0].id);
          })
          .catch(() => {});
      });
  }, []);

  useEffect(() => {
    if (!selectedTid) return;
    apiJson<typeof stats>(`/api/tournaments/${selectedTid}/stats`)
      .then((res) => setStats(res))
      .catch(() => {});
  }, [selectedTid]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Simulated Tournament Statistics</h1>
          <p className="text-sm text-slate-400 mt-1">
            Live leaderboards calculated exclusively from simulated matches inside each tournament.
          </p>
        </div>
        {tournaments.length > 0 && (
          <select
            value={selectedTid}
            onChange={(e) => setSelectedTid(Number(e.target.value))}
            className="px-3 py-2 text-sm bg-[#142038] border border-slate-700 rounded-lg"
          >
            {tournaments.map((t) => (
              <option key={t.tournament.id} value={t.tournament.id}>
                {t.tournament.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {!selectedTid ? (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-10 text-center">
          <p className="text-sm text-slate-400">Create or join a tournament to view live Orange Cap and Purple Cap leaderboards.</p>
          <button onClick={() => onNavigate('/create')} className="mt-4 px-4 py-2 bg-[#0D6E4F] text-white text-sm font-semibold rounded-lg">
            Create Tournament
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {stats.awards && (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[#142038] border border-orange-500/35 rounded-xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-orange-300">Orange Cap</p>
                <p className="text-base font-bold text-slate-100 mt-1 truncate">{stats.awards.orangeCap?.playerName ?? '—'}</p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  {stats.awards.orangeCap ? `${stats.awards.orangeCap.franchiseCode} · ${stats.awards.orangeCap.runs} runs` : 'No data'}
                </p>
              </div>
              <div className="bg-[#142038] border border-purple-500/35 rounded-xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-purple-300">Purple Cap</p>
                <p className="text-base font-bold text-slate-100 mt-1 truncate">{stats.awards.purpleCap?.playerName ?? '—'}</p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  {stats.awards.purpleCap ? `${stats.awards.purpleCap.franchiseCode} · ${stats.awards.purpleCap.wickets} wkts` : 'No data'}
                </p>
              </div>
              <div className="bg-[#142038] border border-emerald-500/35 rounded-xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-400">Best Strike Rate</p>
                <p className="text-base font-bold text-slate-100 mt-1 truncate">{stats.awards.bestStrikeRate?.playerName ?? '—'}</p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  {stats.awards.bestStrikeRate ? `${stats.awards.bestStrikeRate.franchiseCode} · SR ${stats.awards.bestStrikeRate.strikeRate}` : 'No data'}
                </p>
              </div>
              <div className="bg-[#142038] border border-sky-500/35 rounded-xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-300">Best Economy</p>
                <p className="text-base font-bold text-slate-100 mt-1 truncate">{stats.awards.bestEconomy?.playerName ?? '—'}</p>
                <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                  {stats.awards.bestEconomy ? `${stats.awards.bestEconomy.franchiseCode} · Econ ${stats.awards.bestEconomy.economy}` : 'No data'}
                </p>
              </div>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-cyan-500/20">
                <h2 className="text-base font-bold text-slate-100">Top Run Scorers (Orange Cap)</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs font-semibold text-slate-400 text-left">
                    <th className="py-2.5 px-4">Player</th>
                    <th className="py-2.5 px-2 text-right">M</th>
                    <th className="py-2.5 px-2 text-right">Runs</th>
                    <th className="py-2.5 px-2 text-right">SR</th>
                    <th className="py-2.5 px-4 text-right">6s</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cyan-500/15">
                  {stats.batting.length === 0 ? (
                    <tr><td colSpan={5} className="py-6 text-center text-xs text-slate-400">No completed innings yet.</td></tr>
                  ) : (
                    stats.batting.map((b) => (
                      <tr key={b.playerId}>
                        <td className="py-2.5 px-4 font-medium text-slate-100">{b.playerName} <span className="text-xs text-slate-400 font-mono">{b.franchiseCode}</span></td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{b.matches}</td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">{b.runs}</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{b.strikeRate}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{b.sixes}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-500/20">
              <h2 className="text-base font-bold text-slate-100">Top Wicket Takers (Purple Cap)</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs font-semibold text-slate-400 text-left">
                    <th className="py-2.5 px-4">Player</th>
                    <th className="py-2.5 px-2 text-right">M</th>
                    <th className="py-2.5 px-2 text-right">Wkts</th>
                    <th className="py-2.5 px-2 text-right">Econ</th>
                    <th className="py-2.5 px-4 text-right">Runs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cyan-500/15">
                  {stats.bowling.length === 0 ? (
                    <tr><td colSpan={5} className="py-6 text-center text-xs text-slate-400">No completed innings yet.</td></tr>
                  ) : (
                    stats.bowling.map((bw) => (
                      <tr key={bw.playerId}>
                        <td className="py-2.5 px-4 font-medium text-slate-100">{bw.playerName} <span className="text-xs text-slate-400 font-mono">{bw.franchiseCode}</span></td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{bw.matches}</td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">{bw.wickets}</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{bw.economy}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{bw.runsConceded}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminPage() {
  const { dbUser } = useAuth();
  const [data, setData] = useState<{
    users: Array<{
      id: number;
      username: string;
      email: string;
      displayName: string;
      role: string;
      totalPlaySeconds: number;
      lastActiveAt: string | null;
      createdAt: string;
      online: boolean;
      tournamentsJoined: number;
      matchesPlayed: number;
    }>;
    reports: Array<{ id: number; reason: string; status: string; createdAt: string }>;
    activeMatches: Array<{
      id: number;
      tournamentId: number;
      tournamentName: string;
      matchNumber: number;
      stage: string;
      status: string;
      homeCode: string;
      awayCode: string;
      homeScoreText: string | null;
      awayScoreText: string | null;
      updatedAt: string;
      elapsedSeconds: number;
      owners: Array<{
        userId: number;
        username: string;
        email: string;
        displayName: string;
        franchiseCode: string;
        online: boolean;
      }>;
    }>;
    runningTournaments: Array<{
      id: number;
      name: string;
      visibility: string;
      status: string;
      season: string;
      creatorUsername: string;
      creatorEmail: string;
      creatorName: string;
      humanCount: number;
      completedMatches: number;
      totalMatches: number;
      createdAt: string;
    }>;
    allTournaments?: Array<{
      id: number;
      name: string;
      visibility: string;
      status: string;
      season: string;
      creatorUsername: string;
      creatorEmail: string;
      creatorName: string;
      humanCount: number;
      completedMatches: number;
      totalMatches: number;
      championCode?: string | null;
      championName?: string | null;
      createdAt: string;
    }>;
    counts: {
      totalUsers: number;
      tournaments: number;
      completedTournaments?: number;
      players: number;
      matches: number;
      activeMatches: number;
      onlineUsers: number;
    };
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [tournamentFilter, setTournamentFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [confirmTerminateId, setConfirmTerminateId] = useState<number | null>(null);
  const [confirmBulkScope, setConfirmBulkScope] = useState<'completed' | 'all' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [tickNow, setTickNow] = useState<number>(() => Date.now());
  const [loadedAt, setLoadedAt] = useState<number>(() => Date.now());
  const [adminMsg, setAdminMsg] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    apiJson<NonNullable<typeof data>>('/api/admin/overview')
      .then((res) => {
        setData(res);
        setLoadError(null);
        setLoadedAt(Date.now());
        setTickNow(Date.now());
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Unable to load admin overview.');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (dbUser?.role !== 'admin') return;
    load();
    const pollId = setInterval(load, 15000);
    const tickId = setInterval(() => setTickNow(Date.now()), 1000);
    return () => {
      clearInterval(pollId);
      clearInterval(tickId);
    };
  }, [dbUser?.id, dbUser?.role]);

  const formatElapsed = (baseSeconds: number) => {
    const extra = Math.max(0, Math.floor((tickNow - loadedAt) / 1000));
    const total = baseSeconds + extra;
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  };

  const formatPlayTime = (baseSeconds: number, isOnline: boolean) => {
    const extra = isOnline ? Math.max(0, Math.floor((tickNow - loadedAt) / 1000)) : 0;
    const total = Math.max(0, Math.floor(baseSeconds) + extra);
    if (total < 60) return `${total}s`;
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) return `${hrs}h ${mins}m`;
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  };

  const formatLastActive = (iso: string | null, isOnline: boolean) => {
    if (isOnline) return 'Online now';
    if (!iso) return '—';
    const diffSec = Math.max(0, Math.floor((tickNow - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return new Date(iso).toLocaleDateString();
  };

  const handleTerminate = async (tournamentId: number, name: string) => {
    setBusyId(tournamentId);
    setAdminMsg(null);
    try {
      await apiJson(`/api/admin/tournaments/${tournamentId}`, { method: 'DELETE' });
      setConfirmTerminateId(null);
      setAdminMsg(`Deleted tournament "${name}".`);
      load();
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Unable to delete tournament.');
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkDelete = async (scope: 'completed' | 'all') => {
    setBulkBusy(true);
    setAdminMsg(null);
    try {
      const res = await apiJson<{ deletedCount: number; scope: string }>('/api/admin/tournaments/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ scope }),
      });
      setConfirmBulkScope(null);
      setAdminMsg(
        scope === 'completed'
          ? `Deleted ${res.deletedCount} completed tournament(s).`
          : `Deleted all ${res.deletedCount} tournament(s).`,
      );
      load();
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Unable to delete tournaments.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleDownload = async (endpoint: string, filename: string) => {
    setAdminMsg(null);
    try {
      const res = await authFetch(endpoint);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setAdminMsg(`Downloaded ${filename}.`);
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : `Failed to download ${filename}.`);
    }
  };

  if (dbUser?.role !== 'admin') {
    return (
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-8 text-center max-w-md mx-auto">
        <p className="text-sm text-slate-400">Administrator access required.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Platform Administration</h1>
          <p className="text-sm text-slate-400 mt-1">
            Monitor live active matches, inspect users by username and email, and delete any running or completed tournament.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleDownload('/api/admin/export-zip', 'POWERPLAY-git-ready.zip')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-cyan-500/25 to-emerald-500/25 border border-cyan-400/45 hover:border-cyan-300 text-xs font-semibold text-cyan-100 rounded-lg"
          >
            <Download className="w-3.5 h-3.5" />
            Download Git ZIP
          </button>
          <button
            type="button"
            onClick={() => handleDownload('/api/admin/export-report', 'ORIGINALITY_REPORT.md')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-semibold text-emerald-200 rounded-lg"
          >
            <FileText className="w-3.5 h-3.5" />
            Originality Report
          </button>
          <button
            type="button"
            onClick={load}
            className="px-3.5 py-2 border border-slate-700 bg-[#142038] hover:bg-slate-800/80 text-xs font-semibold text-slate-200 rounded-lg"
          >
            Refresh Live Data
          </button>
        </div>
      </div>

      {adminMsg && (
        <div className="p-3.5 rounded-lg bg-slate-700/90 text-white text-xs font-medium">{adminMsg}</div>
      )}

      {/* Global Victory & Losing Match Audio Uploader inside Administration */}
      <CustomAudioManager isAdmin variant="admin" />

      {loadError && (
        <div className="p-4 rounded-xl bg-red-500/12 border border-red-500/40 flex flex-wrap items-center justify-between gap-3 text-xs text-red-300">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={load}
            className="px-3 py-1.5 rounded-lg bg-red-500/20 border border-red-400/50 text-red-100 font-semibold hover:bg-red-500/30"
          >
            Retry
          </button>
        </div>
      )}

      {!data && loading && !loadError && (
        <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-8 text-center text-sm text-slate-400">
          Loading registered users, play time, and live matches...
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
              <p className="text-xs text-slate-400">Registered Users</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-cyan-300 mt-1">{data.counts.totalUsers ?? data.users.length}</p>
            </div>
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
              <p className="text-xs text-slate-400">Online Users Now</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-emerald-400 mt-1">{data.counts.onlineUsers}</p>
            </div>
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
              <p className="text-xs text-slate-400">Active Matches</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-amber-300 mt-1">{data.counts.activeMatches}</p>
            </div>
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
              <p className="text-xs text-slate-400">All Tournaments</p>
              <p className="text-2xl font-mono font-semibold tabular-nums mt-1">{data.counts.tournaments}</p>
            </div>
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
              <p className="text-xs text-slate-400">Catalog Players</p>
              <p className="text-2xl font-mono font-semibold tabular-nums mt-1">{data.counts.players}</p>
            </div>
            <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5">
              <p className="text-xs text-slate-400">Total Matches</p>
              <p className="text-2xl font-mono font-semibold tabular-nums mt-1">{data.counts.matches}</p>
            </div>
          </div>

          {/* Registered Users & Play Time */}
          <div className="bg-[#142038] border border-cyan-500/30 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-sm text-slate-100">
                  Registered Users &amp; Play Time ({data.users.length})
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Live session time ticks automatically for online users; auto-refreshes every 15s.
                </p>
              </div>
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search username, name or email..."
                className="px-3 py-1.5 text-xs bg-[#0F192D] border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 w-full sm:w-64"
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                  <tr>
                    <th className="py-2.5 px-4">User</th>
                    <th className="py-2.5 px-3">Email</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3 text-right">Play Time</th>
                    <th className="py-2.5 px-3">Last Active</th>
                    <th className="py-2.5 px-3 text-right">Leagues</th>
                    <th className="py-2.5 px-3 text-right">Matches</th>
                    <th className="py-2.5 px-4 text-right">Joined</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cyan-500/15">
                  {(() => {
                    const q = userSearch.trim().toLowerCase();
                    const filtered = q
                      ? data.users.filter(
                          (u) =>
                            u.username.toLowerCase().includes(q) ||
                            u.displayName.toLowerCase().includes(q) ||
                            u.email.toLowerCase().includes(q),
                        )
                      : data.users;
                    if (filtered.length === 0) {
                      return (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-xs text-slate-400">
                            No registered users match your search.
                          </td>
                        </tr>
                      );
                    }
                    return filtered.map((u) => (
                      <tr key={u.id} className={u.online ? 'bg-emerald-500/5' : ''}>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                                u.online ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]' : 'bg-slate-600'
                              }`}
                              title={u.online ? 'Online' : 'Offline'}
                            />
                            <div>
                              <p className="font-medium text-slate-100 text-xs">{u.displayName}</p>
                              <p className="font-mono text-[11px] text-cyan-300">@{u.username}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-300 whitespace-nowrap">{u.email}</td>
                        <td className="py-2.5 px-3 text-xs font-mono text-slate-300 uppercase whitespace-nowrap">{u.role}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs font-bold tabular-nums text-emerald-300 whitespace-nowrap">
                          {formatPlayTime(u.totalPlaySeconds ?? 0, u.online)}
                        </td>
                        <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                          <span className={u.online ? 'text-emerald-300 font-semibold' : 'text-slate-400'}>
                            {formatLastActive(u.lastActiveAt, u.online)}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-200">{u.tournamentsJoined ?? 0}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-200">{u.matchesPlayed ?? 0}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}
                        </td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          </div>

          {/* Active Matches Live Monitor */}
          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-500/20 flex items-center justify-between gap-2">
              <span className="font-semibold text-sm text-slate-100">Active Matches — Live Monitor ({data.activeMatches.length})</span>
              <span className="text-[11px] text-slate-400">Auto-refreshes every 15s</span>
            </div>
            {data.activeMatches.length === 0 ? (
              <p className="p-5 text-xs text-slate-400">No matches are currently in lobby, toss, or live play.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                    <tr>
                      <th className="py-2.5 px-4">Tournament</th>
                      <th className="py-2.5 px-3">Matchup</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Live Time</th>
                      <th className="py-2.5 px-4">Active Owners (Username · Email)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cyan-500/15">
                    {data.activeMatches.map((m) => (
                      <tr key={m.id}>
                        <td className="py-3 px-4 font-medium text-slate-100">
                          <div>{m.tournamentName}</div>
                          <div className="text-[11px] font-mono text-slate-400">#{m.matchNumber} · {m.stage}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-100">{m.homeCode} vs {m.awayCode}</div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {m.homeScoreText ?? '—'} / {m.awayScoreText ?? '—'}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs font-mono text-emerald-400 uppercase">{m.status.replace('_', ' ')}</td>
                        <td className="py-3 px-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-100">
                          {formatElapsed(m.elapsedSeconds)}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {m.owners.length === 0 ? (
                            <span className="text-slate-400">AI vs AI</span>
                          ) : (
                            <div className="space-y-1">
                              {m.owners.map((o) => (
                                <div key={`${m.id}-${o.userId}`} className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-block w-2 h-2 rounded-full ${o.online ? 'bg-emerald-500' : 'bg-slate-300'}`}
                                    title={o.online ? 'Online' : 'Offline'}
                                  />
                                  <span className="font-mono font-semibold text-slate-100">@{o.username}</span>
                                  <span className="text-slate-400">({o.franchiseCode})</span>
                                  <span className="text-slate-400">· {o.email}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* All Tournaments (Active & Completed) + Admin Delete */}
          {(() => {
            const listAll = data.allTournaments ?? data.runningTournaments;
            const completedCount = listAll.filter((t) => t.status === 'completed').length;
            const activeCount = listAll.length - completedCount;
            const visibleList = listAll.filter((t) =>
              tournamentFilter === 'all'
                ? true
                : tournamentFilter === 'completed'
                  ? t.status === 'completed'
                  : t.status !== 'completed',
            );
            return (
              <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-slate-100">
                      All Tournaments ({listAll.length})
                    </span>
                    <div className="inline-flex items-center rounded-lg border border-slate-700 overflow-hidden text-[11px]">
                      {([
                        { id: 'all', label: `All (${listAll.length})` },
                        { id: 'active', label: `Active (${activeCount})` },
                        { id: 'completed', label: `Completed (${completedCount})` },
                      ] as const).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setTournamentFilter(f.id)}
                          className={`px-2.5 py-1 font-semibold transition-colors ${
                            tournamentFilter === f.id
                              ? 'bg-cyan-500/25 text-cyan-200'
                              : 'bg-[#0F192D] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {confirmBulkScope ? (
                      <div className="inline-flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-red-300">
                          Delete {confirmBulkScope === 'completed' ? `${completedCount} completed` : `ALL ${listAll.length}`}?
                        </span>
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => handleBulkDelete(confirmBulkScope)}
                          className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg disabled:opacity-40"
                        >
                          {bulkBusy ? 'Deleting...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBulkScope(null)}
                          className="px-2.5 py-1.5 border border-slate-700 text-slate-300 text-xs font-medium rounded-lg"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        {completedCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setConfirmBulkScope('completed')}
                            className="px-3 py-1.5 border border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 text-xs font-semibold rounded-lg"
                          >
                            Delete Completed ({completedCount})
                          </button>
                        )}
                        {listAll.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setConfirmBulkScope('all')}
                            className="px-3 py-1.5 border border-red-500/45 bg-red-500/10 text-red-300 hover:bg-red-500/20 text-xs font-semibold rounded-lg"
                          >
                            Delete All ({listAll.length})
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {visibleList.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">No tournaments match this filter.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-[#0F192D]/85 border-b border-cyan-500/20 text-xs text-slate-400 text-left">
                        <tr>
                          <th className="py-2.5 px-4">Tournament</th>
                          <th className="py-2.5 px-3">Host (Username · Email)</th>
                          <th className="py-2.5 px-3">Stage</th>
                          <th className="py-2.5 px-3 text-right">Humans</th>
                          <th className="py-2.5 px-3 text-right">Matches</th>
                          <th className="py-2.5 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-cyan-500/15">
                        {visibleList.map((t) => (
                          <tr key={t.id}>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-100">{t.name}</div>
                              <div className="text-[11px] text-slate-400">
                                {t.visibility} · Season {t.season}
                                {'championCode' in t && t.championCode ? ` · Champ: ${t.championCode}` : ''}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-xs">
                              <div className="font-mono font-semibold text-slate-100">@{t.creatorUsername}</div>
                              <div className="text-slate-400">{t.creatorEmail}</div>
                            </td>
                            <td className="py-3 px-3 text-xs font-mono uppercase">
                              <span className={t.status === 'completed' ? 'text-amber-300 font-semibold' : 'text-emerald-300'}>
                                {t.status}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-xs">{t.humanCount}/10</td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-xs">
                              {t.completedMatches}/{t.totalMatches}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {confirmTerminateId === t.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    disabled={busyId === t.id}
                                    onClick={() => handleTerminate(t.id, t.name)}
                                    className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg disabled:opacity-40"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmTerminateId(null)}
                                    className="px-2.5 py-1.5 border border-slate-700 text-slate-300 text-xs font-medium rounded-lg"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmTerminateId(t.id)}
                                  className="px-3 py-1.5 border border-red-500/35 text-red-400 hover:bg-red-500/15 text-xs font-semibold rounded-lg"
                                >
                                  Delete
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="bg-[#142038] border border-cyan-500/20 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-500/20 font-semibold text-sm">Moderation Reports</div>
            {data.reports.length === 0 ? (
              <p className="p-5 text-xs text-slate-400">No open reports.</p>
            ) : (
              <div className="divide-y divide-cyan-500/15">
                {data.reports.map((r) => (
                  <div key={r.id} className="p-4 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm text-slate-200">{r.reason}</p>
                      <p className="text-xs text-slate-400 mt-0.5">Status: {r.status}</p>
                    </div>
                    {r.status !== 'resolved' && (
                      <button
                        onClick={async () => {
                          await apiJson(`/api/admin/reports/${r.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ status: 'resolved' }),
                          });
                          load();
                        }}
                        className="px-3 py-1.5 bg-slate-700/90 text-white text-xs font-semibold rounded-lg"
                      >
                        Mark Resolved
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
