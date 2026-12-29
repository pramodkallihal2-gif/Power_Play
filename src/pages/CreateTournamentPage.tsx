import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, MessageCircle, ArrowRight } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import { formatCurrencyLakhs } from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { FranchiseBadge } from '../components/FranchiseBadge.tsx';
import type { Franchise, Tournament } from '../types/app.ts';

export function CreateTournamentPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { dbUser, openAuthModal } = useAuth();
  const [franchises, setFranchises] = useState<Franchise[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [season, setSeason] = useState('2026');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [squadMode, setSquadMode] = useState<'mega_auction' | 'official_squads'>('mega_auction');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [franchiseId, setFranchiseId] = useState<number>(0);
  const [retentionEnabled, setRetentionEnabled] = useState(true);
  const [maxRetentions, setMaxRetentions] = useState(4);
  const [totalPurseLakhs, setTotalPurseLakhs] = useState(12000);
  const [oversPerInnings, setOversPerInnings] = useState<5 | 10 | 20>(20);
  const [matchesPerOpponent, setMatchesPerOpponent] = useState<1 | 2>(1);
  const [minSquadSize, setMinSquadSize] = useState(18);
  const [maxSquadSize, setMaxSquadSize] = useState(25);
  const [maxOverseas, setMaxOverseas] = useState(8);
  const [impactPlayerEnabled, setImpactPlayerEnabled] = useState(true);
  const [aiFillEmptyTeams, setAiFillEmptyTeams] = useState(true);
  const [retentionSlabs, setRetentionSlabs] = useState('1800, 1400, 1100, 800');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdTournament, setCreatedTournament] = useState<Tournament | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    apiJson<{ franchises: Franchise[] }>('/api/franchises')
      .then((res) => {
        setFranchises(res.franchises);
        if (res.franchises[0]) setFranchiseId(res.franchises[0].id);
      })
      .catch((err) => console.error(err));
  }, []);

  if (!dbUser) {
    return (
      <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-10 text-center max-w-lg mx-auto mt-10">
        <h1 className="text-xl font-bold text-slate-100">Sign in to create a tournament</h1>
        <p className="text-sm text-slate-400 mt-2">
          You need an account to own a franchise and configure league rules.
        </p>
        <button
          onClick={openAuthModal}
          className="mt-5 px-5 py-2.5 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg"
        >
          Sign In
        </button>
      </div>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const parsedSlabs = retentionSlabs
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n >= 50);

      const res = await apiJson<{ tournament: Tournament }>('/api/tournaments', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          season,
          visibility,
          squadMode,
          timezone,
          franchiseId,
          retentionEnabled,
          maxRetentions,
          retentionCostLakhs: parsedSlabs.length > 0 ? parsedSlabs : [1800, 1400, 1100, 800],
          totalPurseLakhs,
          oversPerInnings,
          matchesPerOpponent,
          minSquadSize,
          maxSquadSize,
          maxOverseas,
          impactPlayerEnabled,
          aiFillEmptyTeams,
        }),
      });
      setCreatedTournament(res.tournament);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tournament.');
    } finally {
      setBusy(false);
    }
  };

  if (createdTournament) {
    const shareUrl = `${window.location.origin}/tournaments/${createdTournament.id}?code=${encodeURIComponent(createdTournament.inviteCode)}`;
    const waText = `Join my IPL tournament "${createdTournament.name}" (Season ${createdTournament.season}, ${createdTournament.oversPerInnings} overs) on POWERPLAY!\n\nInvite Code: ${createdTournament.inviteCode}\nJoin here: ${shareUrl}`;
    const waHref = `https://wa.me/?text=${encodeURIComponent(waText)}`;
    const handleCopyShare = () => {
      navigator.clipboard?.writeText(shareUrl).catch(() => {});
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    };

    return (
      <div className="max-w-xl mx-auto mt-8 bg-[#142038] border border-cyan-400/35 rounded-2xl p-8 space-y-6 shadow-2xl">
        <div className="space-y-2 text-center">
          <p className="text-xs font-mono font-bold uppercase tracking-widest text-cyan-300">Tournament Created</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">{createdTournament.name}</h1>
          <p className="text-sm text-slate-300">
            Invite your friends to claim their IPL franchises before registration closes.
          </p>
        </div>

        <div className="rounded-xl bg-[#0F192D] border border-cyan-500/25 p-4 text-center space-y-1">
          <p className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">Invite Code</p>
          <p className="text-2xl font-mono font-bold tracking-widest text-cyan-300">{createdTournament.inviteCode}</p>
          <p className="text-[11px] text-slate-400 break-all pt-1">{shareUrl}</p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#25D366] hover:bg-[#1ebe5b] text-slate-950 font-bold text-sm transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            Send on WhatsApp
          </a>
          <button
            type="button"
            onClick={handleCopyShare}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl border border-cyan-400/35 hover:bg-cyan-500/15 text-cyan-100 font-semibold text-sm transition-colors whitespace-nowrap"
          >
            {copiedLink ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
            {copiedLink ? 'Link Copied' : 'Copy Link'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => onNavigate(`/tournaments/${createdTournament.id}`)}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-slate-950 font-bold text-sm transition-all"
        >
          Open Tournament Lobby
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">Create Tournament</h1>
        <p className="text-sm text-slate-400 mt-1">
          Choose whether AI takes over unclaimed franchises or only human-owned teams compete across the league and playoffs.
        </p>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-500/12 border border-red-500/35 text-sm text-red-400">{error}</div>
      )}

      {/* Basic Info */}
      <section className="bg-[#142038] border border-cyan-500/20 rounded-xl p-6 space-y-5">
        <h2 className="text-base font-semibold text-slate-100">1. Tournament Details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1">Tournament Name</label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Champions Premier League 2026"
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="House rules, schedule expectations, or league description..."
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">IPL Season</label>
            <select
              value={season}
              onChange={(e) => setSeason(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg bg-[#142038]"
            >
              <option value="2026">2026 (Post Mini-Auction)</option>
              <option value="2025">2025</option>
              <option value="2024">2024</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Visibility</label>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg bg-[#142038]"
            >
              <option value="public">Public (listed in Explore)</option>
              <option value="private">Private (invite code only)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Tournament Timezone</label>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg bg-[#142038]"
            >
              <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
              <option value="UTC">UTC</option>
              <option value="Europe/London">Europe/London</option>
              <option value="America/New_York">America/New_York</option>
              <option value="Asia/Dubai">Asia/Dubai</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Squad Acquisition</label>
            <select
              value={squadMode}
              onChange={(e) => setSquadMode(e.target.value as 'mega_auction' | 'official_squads')}
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg bg-[#142038]"
            >
              <option value="mega_auction">Retention + Randomized Mega Auction</option>
              <option value="official_squads">Official Season Squads</option>
            </select>
          </div>
        </div>

        {/* Team Control Mode: AI Takeover vs Human-Only Teams */}
        <div className="pt-4 border-t border-cyan-500/20 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Unclaimed Team Handling</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Choose whether AI fills empty franchise slots or only human-owned teams play the league and playoffs.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setAiFillEmptyTeams(true)}
              className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                aiFillEmptyTeams
                  ? 'border-cyan-400 bg-cyan-500/15 ring-1 ring-cyan-400/50'
                  : 'border-slate-700 bg-[#0F192D] hover:border-slate-500'
              }`}
            >
              <p className={`text-sm font-bold ${aiFillEmptyTeams ? 'text-cyan-200' : 'text-slate-200'}`}>
                AI Takeover Empty Teams
              </p>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                All 10 IPL franchises compete. Any unclaimed slots are managed by strategic AI in auctions, trades, league, and playoffs.
              </p>
            </button>
            <button
              type="button"
              onClick={() => setAiFillEmptyTeams(false)}
              className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                !aiFillEmptyTeams
                  ? 'border-emerald-400 bg-emerald-500/15 ring-1 ring-emerald-400/50'
                  : 'border-slate-700 bg-[#0F192D] hover:border-slate-500'
              }`}
            >
              <p className={`text-sm font-bold ${!aiFillEmptyTeams ? 'text-emerald-200' : 'text-slate-200'}`}>
                Human-Only Teams
              </p>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                Only teams claimed by human players enter the league &amp; playoffs (no AI-owned teams). AI is still used for match simulation math, auto-fielding, and optional auto-takeover.
              </p>
            </button>
          </div>
        </div>
      </section>

      {/* Franchise Selection */}
      <section className="bg-[#142038] border border-cyan-500/20 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">2. Claim Your Franchise</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Select which IPL franchise you will own. Up to nine additional friends can claim remaining teams before registration closes, and any unclaimed teams are managed by AI.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {franchises.map((f) => {
            const selected = franchiseId === f.id;
            return (
              <button
                type="button"
                key={f.id}
                onClick={() => setFranchiseId(f.id)}
                className={`p-3 rounded-lg border text-left transition-colors flex items-center gap-3 ${
                  selected
                    ? 'border-[#0D6E4F] bg-[#0D6E4F]/5 ring-1 ring-[#0D6E4F]'
                    : 'border-cyan-500/20 hover:border-slate-700 bg-[#142038]'
                }`}
              >
                <FranchiseBadge code={f.code} primaryColor={f.primaryColor} textColor={f.textColor} size="sm" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-100 truncate">{f.shortName}</p>
                  <p className="text-[11px] text-slate-400 truncate">{f.city}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Format & Retention */}
      <section className="bg-[#142038] border border-cyan-500/20 rounded-xl p-6 space-y-5">
        <h2 className="text-base font-semibold text-slate-100">3. Match Format & Retention Rules</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Overs Per Innings</label>
            <select
              value={oversPerInnings}
              onChange={(e) => setOversPerInnings(Number(e.target.value) as 5 | 10 | 20)}
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg bg-[#142038]"
            >
              <option value={20}>20 Overs (Full T20)</option>
              <option value={10}>10 Overs (Quick T10)</option>
              <option value={5}>5 Overs (Express)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">League Schedule</label>
            <select
              value={matchesPerOpponent}
              onChange={(e) => setMatchesPerOpponent(Number(e.target.value) as 1 | 2)}
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg bg-[#142038]"
            >
              <option value={1}>Single Round-Robin (45 + 4 playoffs)</option>
              <option value={2}>Double Round-Robin (90 + 4 playoffs)</option>
            </select>
          </div>
          <div className="flex items-end pb-2">
            <label className="inline-flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={impactPlayerEnabled}
                onChange={(e) => setImpactPlayerEnabled(e.target.checked)}
                className="rounded border-slate-700 text-emerald-400"
              />
              Enable Impact Player rule
            </label>
          </div>
        </div>

        {squadMode === 'mega_auction' && (
          <div className="pt-4 border-t border-cyan-500/20 space-y-4">
            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={retentionEnabled}
                  onChange={(e) => setRetentionEnabled(e.target.checked)}
                  className="rounded border-slate-700 text-emerald-400"
                />
                Allow pre-auction player retentions
              </label>
              <span className="text-xs text-cyan-300 font-mono tabular-nums">
                IPL Rule: 18–25 Squad · 8 OS · {formatCurrencyLakhs(totalPurseLakhs)}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Total Purse (Lakhs INR)</label>
                <input
                  type="number"
                  min={6000}
                  max={20000}
                  step={500}
                  value={totalPurseLakhs}
                  onChange={(e) => setTotalPurseLakhs(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Min Squad Size (IPL: 18)</label>
                <input
                  type="number"
                  min={12}
                  max={25}
                  value={minSquadSize}
                  onChange={(e) => setMinSquadSize(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Max Squad Size (IPL: 25)</label>
                <input
                  type="number"
                  min={15}
                  max={30}
                  value={maxSquadSize}
                  onChange={(e) => setMaxSquadSize(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Max Overseas in Squad</label>
                <input
                  type="number"
                  min={4}
                  max={10}
                  value={maxOverseas}
                  onChange={(e) => setMaxOverseas(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-700 rounded-lg"
                />
              </div>
              {retentionEnabled && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Max Retentions Per Team</label>
                    <input
                      type="number"
                      min={1}
                      max={6}
                      value={maxRetentions}
                      onChange={(e) => setMaxRetentions(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Retention Slabs (Lakhs)</label>
                    <input
                      type="text"
                      value={retentionSlabs}
                      onChange={(e) => setRetentionSlabs(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-700 rounded-lg"
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy || !franchiseId}
          className="px-6 py-2.5 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50"
        >
          {busy ? 'Creating Tournament...' : 'Create Tournament'}
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="px-5 py-2.5 border border-slate-700 hover:bg-slate-800/80 text-slate-300 text-sm font-medium rounded-lg"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
