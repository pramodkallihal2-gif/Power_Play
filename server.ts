import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import * as dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';

import { db, pool } from './src/db/index.ts';
import {
  auctionStates,
  franchises,
  matches,
  matchMessages,
  playerMatchStats,
  players,
  playerTrades,
  reports,
  tournamentInvitations,
  tournamentMessages,
  tournaments,
  tournamentSquadPlayers,
  tournamentTeams,
  users,
} from './src/db/schema.ts';
import { requireAuth, optionalAuth, requireAdmin, type AuthRequest } from './src/middleware/auth.ts';
import { ensureSeedData } from './src/server/seed-db.ts';
import { broadcastRoom, broadcastRoomToUsers, broadcastUser, getGlobalOnlineUserCount, getGlobalOnlineUserIds, getRoomOnlineUsers, initWebSocketServer, registerUserJoinHook } from './src/server/ws-hub.ts';
import { selectAiRetentions } from './src/server/ai-manager.ts';
import { ensureExtraSchema } from './src/server/whatsapp-service.ts';
import {
  clearTournamentPhaseReminders,
  listRemindersForTournament,
  markOwnerResponded,
  sweepRetentionTakeovers,
  triggerWhatsappTakeoverReminder,
} from './src/server/takeover-reminder-service.ts';
import {
  approveAndStartMegaAuction,
  completeAuctionAndScheduleLeague,
  fastForwardAuctionAi,
  getAuctionSnapshot,
  handleUserRejoinedAuction,
  initializeMegaAuction,
  passAuctionLot,
  placeAuctionBid,
  resolveCurrentAuctionLot,
  sweepExpiredAuctionLots,
} from './src/server/auction-service.ts';
import { generateLeagueFixtures } from './src/server/schedule-service.ts';
import {
  autoPickNextBowler,
  executeSkip,
  getFullMatchDetail,
  getTournamentMatchesList,
  savePlayingXi,
  selectNextBatter,
  selectNextBowler,
  selectOpeners,
  setMatchReady,
  simulateFullAiMatch,
  stepOneDelivery,
  submitTossDecision,
  toggleAutoSimDecisions,
  updateFieldSetting,
  useImpactPlayer,
} from './src/server/match-service.ts';
import {
  cancelTrade,
  generateAiLeagueTrades,
  getTradeWindowState,
  listPendingTradeNotificationsForUser,
  listTournamentTrades,
  proposePlayerTrade,
  respondToTrade,
  setTradeWindowClosedByHost,
} from './src/server/trade-service.ts';

dotenv.config();

const app = express();
app.set('trust proxy', 1);
app.use((req, res, next) => {
  // Let /api/audio/:kind use its own larger JSON limit so 3.8 MB+ videos and audio clips are never rejected with 413
  if (req.path.startsWith('/api/audio/')) return next();
  express.json({ limit: '1mb' })(req, res, next);
});

// Helper to parse numeric ID params cleanly
function parseId(val: string): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// ========================
// CUSTOM VICTORY / LOSING AUDIO & WINNER GLIMPSE MEDIA
// ========================
const ALLOWED_AUDIO_KINDS = new Set(['victory_anthem', 'defeat_sting', 'winner_glimpse', 'champion_audio']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
]);
const ALLOWED_GLIMPSE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/3gpp',
  'video/3gpp2',
  'video/mpeg',
  'video/x-matroska',
  'video/x-msvideo',
  'video/ogg',
]);

function inferGlimpseMimeFromName(filename: string): string | null {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'mp4': return 'video/mp4';
    case 'webm': return 'video/webm';
    case 'mov': return 'video/quicktime';
    case 'm4v': return 'video/x-m4v';
    case '3gp': return 'video/3gpp';
    case '3g2': return 'video/3gpp2';
    case 'mpeg':
    case 'mpg': return 'video/mpeg';
    case 'mkv': return 'video/x-matroska';
    case 'avi': return 'video/x-msvideo';
    case 'ogv': return 'video/ogg';
    default: return null;
  }
}

app.get('/api/audio/meta', async (_req, res) => {
  try {
    await ensureExtraSchema();
    const { rows } = await pool.query<{
      key: string;
      mime_type: string;
      filename: string;
      updated_at: string;
    }>(`SELECT key, mime_type, filename, updated_at FROM custom_audio`);
    const meta: Record<string, { filename: string; mimeType: string; updatedAt: string } | null> = {
      victory_anthem: null,
      defeat_sting: null,
      winner_glimpse: null,
      champion_audio: null,
    };
    for (const r of rows) {
      if (ALLOWED_AUDIO_KINDS.has(r.key)) {
        meta[r.key] = {
          filename: r.filename,
          mimeType: r.mime_type,
          updatedAt: r.updated_at,
        };
      }
    }
    res.json({ audio: meta });
  } catch (err) {
    console.error('Audio meta fetch failed:', err);
    res.status(500).json({ error: 'Failed to load custom media info.' });
  }
});

app.get('/api/audio/:kind', async (req, res) => {
  try {
    const kind = String(req.params.kind);
    if (!ALLOWED_AUDIO_KINDS.has(kind)) {
      res.status(404).json({ error: 'Media slot not found.' });
      return;
    }
    await ensureExtraSchema();
    const { rows } = await pool.query<{
      mime_type: string;
      filename: string;
      data_base64: string;
    }>(`SELECT mime_type, filename, data_base64 FROM custom_audio WHERE key = $1 LIMIT 1`, [kind]);
    if (!rows[0]) {
      res.status(404).json({ error: 'No custom media uploaded.' });
      return;
    }
    const buf = Buffer.from(rows[0].data_base64, 'base64');
    const total = buf.length;
    res.setHeader('Content-Type', rows[0].mime_type);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-cache');

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!m) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const chunk = buf.subarray(start, end + 1);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(chunk.length));
      res.send(chunk);
      return;
    }

    res.setHeader('Content-Length', String(total));
    res.send(buf);
  } catch (err) {
    console.error('Audio stream failed:', err);
    res.status(500).json({ error: 'Failed to load media.' });
  }
});

app.post(
  '/api/audio/:kind',
  express.json({ limit: '40mb' }),
  requireAuth,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const kind = String(req.params.kind);
      if (!ALLOWED_AUDIO_KINDS.has(kind)) {
        res.status(400).json({ error: 'Invalid media slot.' });
        return;
      }
      const schema = z.object({
        filename: z.string().min(1).max(120),
        mimeType: z.string().max(80).optional().default(''),
        dataBase64: z.string().min(16),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid media upload payload.' });
        return;
      }
      const isGlimpse = kind === 'winner_glimpse';
      let mime = (parsed.data.mimeType || '').toLowerCase().split(';')[0].trim();
      if (isGlimpse && (!mime || mime === 'application/octet-stream' || !ALLOWED_GLIMPSE_MIMES.has(mime))) {
        const inferred = inferGlimpseMimeFromName(parsed.data.filename);
        if (inferred) mime = inferred;
      }
      if (isGlimpse ? !ALLOWED_GLIMPSE_MIMES.has(mime) : !ALLOWED_AUDIO_MIMES.has(mime)) {
        res.status(400).json({
          error: isGlimpse
            ? 'Unsupported format. Please upload PNG, JPG, WebP, GIF, MP4, MOV, WebM, M4V, 3GP, MKV, AVI, or OGV.'
            : 'Unsupported audio format. Please upload MP3, WAV, OGG, M4A, AAC, or WebM.',
        });
        return;
      }
      const cleanedBase64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
      const approxBytes = Math.floor((cleanedBase64.length * 3) / 4);
      const maxBytes = isGlimpse ? 25 * 1024 * 1024 : kind === 'champion_audio' ? 10 * 1024 * 1024 : 6 * 1024 * 1024;
      if (approxBytes > maxBytes) {
        res.status(400).json({ error: `File is too large (max ${isGlimpse ? 25 : kind === 'champion_audio' ? 10 : 6} MB).` });
        return;
      }
      const safeFilename = parsed.data.filename.replace(/[^\w.\- ()]/g, '_').slice(0, 120);
      await ensureExtraSchema();
      await pool.query(
        `INSERT INTO custom_audio (key, mime_type, filename, data_base64, updated_by_user_id, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (key) DO UPDATE SET
           mime_type = EXCLUDED.mime_type,
           filename = EXCLUDED.filename,
           data_base64 = EXCLUDED.data_base64,
           updated_by_user_id = EXCLUDED.updated_by_user_id,
           updated_at = now()`,
        [kind, mime, safeFilename, cleanedBase64, req.dbUser!.id],
      );
      res.json({
        saved: true,
        key: kind,
        filename: safeFilename,
        mimeType: mime,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('Audio upload failed:', err);
      res.status(500).json({ error: 'Failed to save custom media.' });
    }
  },
);

app.delete('/api/audio/:kind', requireAuth, requireAdmin, async (req, res) => {
  try {
    const kind = String(req.params.kind);
    if (!ALLOWED_AUDIO_KINDS.has(kind)) {
      res.status(400).json({ error: 'Invalid media slot.' });
      return;
    }
    await ensureExtraSchema();
    await pool.query(`DELETE FROM custom_audio WHERE key = $1`, [kind]);
    res.json({ deleted: true, key: kind });
  } catch (err) {
    console.error('Audio delete failed:', err);
    res.status(500).json({ error: 'Failed to delete custom media.' });
  }
});

// Lazy seed helper attached to catalog / tournament reads
app.get('/api/franchises', async (_req, res) => {
  try {
    await ensureSeedData();
    const list = await db.select().from(franchises).orderBy(asc(franchises.id));
    res.json({ franchises: list });
  } catch (err) {
    console.error('Error loading franchises:', err);
    res.status(500).json({ error: 'Failed to load IPL franchises.' });
  }
});

app.get('/api/players', async (req, res) => {
  try {
    await ensureSeedData();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const role = typeof req.query.role === 'string' ? req.query.role.trim() : '';
    const overseas = typeof req.query.overseas === 'string' ? req.query.overseas.trim() : '';
    const franchise = typeof req.query.franchise === 'string' ? req.query.franchise.trim() : '';

    const conditions = [];
    if (search) conditions.push(or(ilike(players.name, `%${search}%`), ilike(players.country, `%${search}%`)));
    if (role && ['batter', 'bowler', 'all_rounder', 'wicketkeeper'].includes(role)) {
      conditions.push(eq(players.role, role));
    }
    if (overseas === 'true') conditions.push(eq(players.isOverseas, true));
    if (overseas === 'false') conditions.push(eq(players.isOverseas, false));
    if (franchise) conditions.push(eq(players.defaultFranchiseCode, franchise.toUpperCase()));

    const list =
      conditions.length > 0
        ? await db.select().from(players).where(and(...conditions)).orderBy(desc(players.overallRating))
        : await db.select().from(players).orderBy(desc(players.overallRating));

    res.json({ players: list });
  } catch (err) {
    console.error('Error loading players:', err);
    res.status(500).json({ error: 'Failed to load player database.' });
  }
});

// ========================
// AUTH & USER PROFILE
// ========================
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  res.json({ user: req.dbUser });
});

app.post('/api/me/heartbeat', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      elapsedSeconds: z.number().finite().min(0).max(120).optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    const requested = parsed.success ? Math.round(parsed.data.elapsedSeconds ?? 0) : 0;

    const now = Date.now();
    const [existing] = await db
      .select({ lastActiveAt: users.lastActiveAt, totalPlaySeconds: users.totalPlaySeconds })
      .from(users)
      .where(eq(users.id, req.dbUser!.id))
      .limit(1);

    // Server-side clamp so play time cannot be spoofed faster than real wall-clock elapsed time
    const serverGapSec = existing?.lastActiveAt
      ? Math.max(0, Math.floor((now - new Date(existing.lastActiveAt).getTime()) / 1000))
      : 0;
    const creditSec = Math.max(0, Math.min(requested, Math.max(15, serverGapSec + 5), 90));

    const [updated] = await db
      .update(users)
      .set({
        totalPlaySeconds: sql`${users.totalPlaySeconds} + ${creditSec}`,
        lastActiveAt: new Date(now),
      })
      .where(eq(users.id, req.dbUser!.id))
      .returning({
        totalPlaySeconds: users.totalPlaySeconds,
        lastActiveAt: users.lastActiveAt,
      });

    res.json({
      totalPlaySeconds: updated?.totalPlaySeconds ?? existing?.totalPlaySeconds ?? 0,
      lastActiveAt: updated?.lastActiveAt ?? new Date(now),
    });
  } catch (err) {
    console.error('Heartbeat failed:', err);
    res.status(500).json({ error: 'Failed to record play time.' });
  }
});

app.patch('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      displayName: z.string().min(2).max(50).optional(),
      username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/).optional(),
      bio: z.string().max(240).optional(),
      whatsappPhone: z.string().max(24).optional(),
      ntfyTopic: z.string().max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile details.' });
      return;
    }
    const cleanPhone =
      parsed.data.whatsappPhone !== undefined
        ? parsed.data.whatsappPhone.replace(/[^\d+\- ]/g, '').trim()
        : undefined;
    const cleanNtfy =
      parsed.data.ntfyTopic !== undefined
        ? parsed.data.ntfyTopic
            .trim()
            .replace(/^https?:\/\/ntfy\.sh\//i, '')
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 64)
        : undefined;
    await ensureExtraSchema();
    const [updated] = await db
      .update(users)
      .set({
        ...(parsed.data.displayName !== undefined ? { displayName: parsed.data.displayName.trim() } : {}),
        ...(parsed.data.username !== undefined ? { username: parsed.data.username.trim() } : {}),
        ...(parsed.data.bio !== undefined ? { bio: parsed.data.bio.trim() } : {}),
        ...(cleanPhone !== undefined ? { whatsappPhone: cleanPhone } : {}),
        ...(cleanNtfy !== undefined ? { ntfyTopic: cleanNtfy } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.dbUser!.id))
      .returning();
    res.json({ user: updated });
  } catch (err) {
    console.error('Profile update failed:', err);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

app.delete('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.dbUser!.id;
    // Release any franchises to AI instead of breaking tournament history
    await db
      .update(tournamentTeams)
      .set({ ownerUserId: null, isAi: true })
      .where(eq(tournamentTeams.ownerUserId, uid));
    await db.update(users).set({
      displayName: 'Deleted Manager',
      email: `deleted_${uid}@powerplay.local`,
      bio: '',
      updatedAt: new Date(),
    }).where(eq(users.id, uid));
    res.json({ deleted: true });
  } catch (err) {
    console.error('Account deletion failed:', err);
    res.status(500).json({ error: 'Failed to delete account.' });
  }
});

// ========================
// DASHBOARD & TOURNAMENTS
// ========================
app.get('/api/dashboard', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const uid = req.dbUser!.id;
    const email = req.dbUser!.email.toLowerCase();

    const myTeamRows = await db
      .select({
        team: tournamentTeams,
        tournament: tournaments,
        franchise: franchises,
      })
      .from(tournamentTeams)
      .innerJoin(tournaments, eq(tournamentTeams.tournamentId, tournaments.id))
      .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
      .where(eq(tournamentTeams.ownerUserId, uid))
      .orderBy(desc(tournaments.updatedAt));

    const tournamentIds = myTeamRows.map((r) => r.tournament.id);
    const countsByT = new Map<number, { humans: number; ai: number }>();
    const positionByT = new Map<number, number>();
    const nextMatchByT = new Map<number, typeof matches.$inferSelect | null>();

    if (tournamentIds.length > 0) {
      const allTeams = await db
        .select()
        .from(tournamentTeams)
        .where(inArray(tournamentTeams.tournamentId, tournamentIds));

      for (const tid of tournamentIds) {
        const tTeams = allTeams.filter((t) => t.tournamentId === tid);
        const humans = tTeams.filter((t) => !t.isAi && t.ownerUserId !== null).length;
        countsByT.set(tid, { humans, ai: tTeams.length - humans });
        const sorted = [...tTeams].sort((a, b) => {
          if (b.points !== a.points) return b.points - a.points;
          if (b.nrr !== a.nrr) return b.nrr - a.nrr;
          return b.won - a.won;
        });
        const mine = myTeamRows.find((r) => r.tournament.id === tid)?.team;
        if (mine) {
          positionByT.set(tid, sorted.findIndex((s) => s.id === mine.id) + 1);
        }
      }

      const upcomingMatches = await db
        .select()
        .from(matches)
        .where(
          and(
            inArray(matches.tournamentId, tournamentIds),
            or(eq(matches.status, 'scheduled'), eq(matches.status, 'lobby'), eq(matches.status, 'toss'), eq(matches.status, 'in_progress')),
          ),
        )
        .orderBy(asc(matches.matchNumber));

      for (const row of myTeamRows) {
        const nm = upcomingMatches.find(
          (m) =>
            m.tournamentId === row.tournament.id &&
            (m.homeTeamId === row.team.id || m.awayTeamId === row.team.id),
        );
        nextMatchByT.set(row.tournament.id, nm ?? null);
      }
    }

    const invitations = await db
      .select({
        invite: tournamentInvitations,
        tournament: tournaments,
        inviterName: users.displayName,
      })
      .from(tournamentInvitations)
      .innerJoin(tournaments, eq(tournamentInvitations.tournamentId, tournaments.id))
      .innerJoin(users, eq(tournamentInvitations.invitedByUserId, users.id))
      .where(and(eq(tournamentInvitations.invitedEmail, email), eq(tournamentInvitations.status, 'pending')));

    res.json({
      myTournaments: myTeamRows.map((r) => ({
        tournament: r.tournament,
        team: r.team,
        franchise: r.franchise,
        humanCount: countsByT.get(r.tournament.id)?.humans ?? 1,
        aiCount: countsByT.get(r.tournament.id)?.ai ?? 9,
        pointsPosition: positionByT.get(r.tournament.id) ?? 1,
        nextMatch: nextMatchByT.get(r.tournament.id) ?? null,
      })),
      invitations,
    });
  } catch (err) {
    console.error('Error loading dashboard:', err);
    res.status(500).json({ error: 'Failed to load dashboard.' });
  }
});

app.get('/api/tournaments', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const visibility = typeof req.query.visibility === 'string' ? req.query.visibility.trim() : 'public';

    const conds = [];
    if (visibility === 'public' || !req.dbUser) {
      conds.push(eq(tournaments.visibility, 'public'));
    } else if (visibility === 'private') {
      conds.push(eq(tournaments.visibility, 'private'));
    }
    if (search) conds.push(ilike(tournaments.name, `%${search}%`));

    const rows =
      conds.length > 0
        ? await db.select().from(tournaments).where(and(...conds)).orderBy(desc(tournaments.createdAt)).limit(50)
        : await db.select().from(tournaments).orderBy(desc(tournaments.createdAt)).limit(50);

    const tIds = rows.map((r) => r.id);
    const teamCounts =
      tIds.length > 0
        ? await db
            .select({
              tournamentId: tournamentTeams.tournamentId,
              humanCount: sql<number>`sum(case when ${tournamentTeams.ownerUserId} is not null and ${tournamentTeams.isAi} = false then 1 else 0 end)::int`,
            })
            .from(tournamentTeams)
            .where(inArray(tournamentTeams.tournamentId, tIds))
            .groupBy(tournamentTeams.tournamentId)
        : [];
    const cMap = new Map(teamCounts.map((c) => [c.tournamentId, c.humanCount]));

    const myOwned =
      req.dbUser && tIds.length > 0
        ? await db
            .select({ tournamentId: tournamentTeams.tournamentId })
            .from(tournamentTeams)
            .where(and(inArray(tournamentTeams.tournamentId, tIds), eq(tournamentTeams.ownerUserId, req.dbUser.id)))
        : [];
    const joinedSet = new Set(myOwned.map((o) => o.tournamentId));

    res.json({
      tournaments: rows.map((t) => {
        const humans = cMap.get(t.id) ?? 0;
        return {
          ...t,
          humanCount: humans,
          availableHumanSlots: Math.max(0, 10 - humans),
          joined: joinedSet.has(t.id),
        };
      }),
    });
  } catch (err) {
    console.error('Error listing tournaments:', err);
    res.status(500).json({ error: 'Failed to load tournaments.' });
  }
});

// Create Tournament (always creates all 10 IPL franchise rows; creator selects their 1st franchise!)
app.post('/api/tournaments', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const schema = z.object({
      name: z.string().min(3).max(80),
      description: z.string().max(400).optional(),
      season: z.string().min(4).max(10).default('2025'),
      visibility: z.enum(['public', 'private']).default('public'),
      squadMode: z.enum(['mega_auction', 'official_squads']).default('mega_auction'),
      timezone: z.string().max(60).default('Asia/Kolkata'),
      registrationDeadline: z.string().optional(),
      franchiseId: z.number().int().positive(),
      retentionEnabled: z.boolean().default(true),
      maxRetentions: z.number().int().min(0).max(6).default(4),
      retentionCostLakhs: z.array(z.number().int().min(50).max(3000)).min(1).max(6).optional(),
      totalPurseLakhs: z.number().int().min(6000).max(20000).default(12000),
      minSquadSize: z.number().int().min(12).max(25).default(18),
      maxSquadSize: z.number().int().min(15).max(30).default(25),
      maxOverseas: z.number().int().min(4).max(10).default(8),
      matchesPerOpponent: z.union([z.literal(1), z.literal(2)]).default(1),
      oversPerInnings: z.union([z.literal(5), z.literal(10), z.literal(20)]).default(20),
      impactPlayerEnabled: z.boolean().default(true),
      aiFillEmptyTeams: z.boolean().default(true),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tournament configuration.', details: parsed.error.flatten() });
      return;
    }
    const d = parsed.data;
    if (d.minSquadSize > d.maxSquadSize) {
      res.status(400).json({ error: 'Minimum squad size cannot exceed maximum squad size.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const allFranchises = await tx.select().from(franchises).orderBy(asc(franchises.id));
      if (allFranchises.length !== 10) {
        throw new Error('IPL franchise catalog is not initialized.');
      }
      if (!allFranchises.some((f) => f.id === d.franchiseId)) {
        throw new Error('Selected franchise is invalid.');
      }

      const inviteCode = `PP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const deadline = d.registrationDeadline
        ? new Date(d.registrationDeadline)
        : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const [tournament] = await tx
        .insert(tournaments)
        .values({
          name: d.name.trim(),
          description: (d.description ?? '').trim(),
          season: d.season,
          visibility: d.visibility,
          inviteCode,
          creatorId: req.dbUser!.id,
          status: 'registration',
          squadMode: d.squadMode,
          timezone: d.timezone,
          registrationDeadline: deadline,
          totalPurseLakhs: d.totalPurseLakhs,
          retentionEnabled: d.squadMode === 'mega_auction' ? d.retentionEnabled : false,
          maxRetentions: d.squadMode === 'mega_auction' ? d.maxRetentions : 0,
          retentionCostLakhs: d.retentionCostLakhs ?? [1800, 1400, 1100, 800, 400],
          minSquadSize: d.minSquadSize,
          maxSquadSize: d.maxSquadSize,
          maxOverseas: d.maxOverseas,
          matchesPerOpponent: d.matchesPerOpponent,
          oversPerInnings: d.oversPerInnings,
          impactPlayerEnabled: d.impactPlayerEnabled,
          aiFillEmptyTeams: d.aiFillEmptyTeams,
        })
        .returning();

      // Create all 10 franchises; creator owns their chosen one, remaining 9 are unclaimed (default isAi=true, ownerUserId=null until claimed or locked)
      const teamValues = allFranchises.map((f) => {
        const isCreatorPick = f.id === d.franchiseId;
        return {
          tournamentId: tournament.id,
          franchiseId: f.id,
          ownerUserId: isCreatorPick ? req.dbUser!.id : null,
          isAi: !isCreatorPick,
          purseRemainingLakhs: d.totalPurseLakhs,
        };
      });

      await tx.insert(tournamentTeams).values(teamValues);
      return tournament;
    });

    res.status(201).json({ tournament: result });
  } catch (err) {
    console.error('Tournament creation failed:', err);
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create tournament.' });
  }
});

// Lookup tournament by invite code
app.get('/api/tournaments/by-code/:code', requireAuth, async (req: AuthRequest, res) => {
  try {
    const code = req.params.code.trim().toUpperCase();
    const [t] = await db.select().from(tournaments).where(eq(tournaments.inviteCode, code)).limit(1);
    if (!t) {
      res.status(404).json({ error: 'No tournament found with that invite code.' });
      return;
    }
    res.json({ tournament: t });
  } catch (err) {
    console.error('Invite lookup failed:', err);
    res.status(500).json({ error: 'Failed to look up invite code.' });
  }
});

// Get full tournament hub details
app.get('/api/tournaments/:id', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeedData();
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }

    const [tournament] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!tournament) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }

    const teamRows = await db
      .select({
        team: tournamentTeams,
        franchise: franchises,
        owner: {
          id: users.id,
          displayName: users.displayName,
          username: users.username,
          avatarUrl: users.avatarUrl,
        },
      })
      .from(tournamentTeams)
      .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
      .leftJoin(users, eq(tournamentTeams.ownerUserId, users.id))
      .where(eq(tournamentTeams.tournamentId, tid));

    // Check private visibility access (allow participants, creator, admin, email-invited users, or valid invite code query param)
    const isParticipant = req.dbUser ? teamRows.some((r) => r.team.ownerUserId === req.dbUser!.id) : false;
    const isCreator = req.dbUser ? tournament.creatorId === req.dbUser.id : false;
    const isAdmin = req.dbUser?.role === 'admin';
    if (tournament.visibility === 'private' && !isParticipant && !isCreator && !isAdmin) {
      const providedCode = typeof req.query.code === 'string' ? req.query.code.trim().toUpperCase() : '';
      const codeMatches = providedCode.length > 0 && providedCode === tournament.inviteCode.toUpperCase();
      let hasEmailInvite = false;
      if (!codeMatches && req.dbUser) {
        const inv = await db
          .select({ id: tournamentInvitations.id })
          .from(tournamentInvitations)
          .where(
            and(
              eq(tournamentInvitations.tournamentId, tid),
              eq(tournamentInvitations.invitedEmail, req.dbUser.email.toLowerCase()),
            ),
          )
          .limit(1);
        hasEmailInvite = inv.length > 0;
      }
      if (!codeMatches && !hasEmailInvite) {
        res.status(403).json({ error: 'This is a private tournament. Use an invite code to view and join.' });
        return;
      }
    }

    // Sort points table standings
    const standings = [...teamRows].sort((a, b) => {
      if (b.team.points !== a.team.points) return b.team.points - a.team.points;
      if (b.team.nrr !== a.team.nrr) return b.team.nrr - a.team.nrr;
      return b.team.won - a.team.won;
    });

    const squadRows = await db
      .select({
        squad: tournamentSquadPlayers,
        player: players,
      })
      .from(tournamentSquadPlayers)
      .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
      .where(eq(tournamentSquadPlayers.tournamentId, tid));

    const matchRows = await getTournamentMatchesList(tid);
    const auctionSnap = tournament.status === 'auction' ? await getAuctionSnapshot(tid) : null;
    const messages = await db
      .select({
        id: tournamentMessages.id,
        body: tournamentMessages.body,
        createdAt: tournamentMessages.createdAt,
        userId: tournamentMessages.userId,
        displayName: users.displayName,
      })
      .from(tournamentMessages)
      .innerJoin(users, eq(tournamentMessages.userId, users.id))
      .where(eq(tournamentMessages.tournamentId, tid))
      .orderBy(desc(tournamentMessages.id))
      .limit(50);

    const humanCount = teamRows.filter((r) => !r.team.isAi && r.team.ownerUserId !== null).length;

    res.json({
      tournament,
      standings,
      teams: teamRows,
      squads: squadRows,
      matches: matchRows,
      auction: auctionSnap,
      messages: messages.reverse(),
      humanCount,
      aiCount: 10 - humanCount,
      availableHumanSlots: Math.max(0, 10 - humanCount),
      onlineUserIds: getRoomOnlineUsers(`tournament:${tid}`),
      myTeam: req.dbUser ? teamRows.find((r) => r.team.ownerUserId === req.dbUser!.id)?.team ?? null : null,
      isCreator,
    });
  } catch (err) {
    console.error('Failed to load tournament detail:', err);
    res.status(500).json({ error: 'Failed to load tournament.' });
  }
});

// MAX 10 HUMAN PARTICIPANT JOIN — Transaction-Safe Backend Enforcement (unclaimed teams remain AI)
app.post('/api/tournaments/:id/join', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const schema = z.object({
      franchiseId: z.number().int().positive(),
      inviteCode: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please select a valid franchise.' });
      return;
    }

    const joined = await db.transaction(async (tx) => {
      // Exclusive row lock on tournament prevents race conditions when claiming the final franchise slot!
      const [tournament] = await tx
        .select()
        .from(tournaments)
        .where(eq(tournaments.id, tid))
        .for('update');
      if (!tournament) throw new Error('Tournament not found.');
      if (tournament.status !== 'registration') {
        throw new Error('Registration for this tournament is closed.');
      }

      if (tournament.visibility === 'private') {
        const provided = (parsed.data.inviteCode ?? '').trim().toUpperCase();
        const hasInvite = await tx
          .select()
          .from(tournamentInvitations)
          .where(
            and(
              eq(tournamentInvitations.tournamentId, tid),
              eq(tournamentInvitations.invitedEmail, req.dbUser!.email.toLowerCase()),
            ),
          )
          .limit(1);
        if (provided !== tournament.inviteCode && hasInvite.length === 0) {
          throw new Error('Valid invite code or invitation is required for this private tournament.');
        }
      }

      const allTeams = await tx
        .select()
        .from(tournamentTeams)
        .where(eq(tournamentTeams.tournamentId, tid))
        .for('update');

      if (allTeams.some((t) => t.ownerUserId === req.dbUser!.id)) {
        throw new Error('You already own a franchise in this tournament.');
      }

      const humanCount = allTeams.filter((t) => !t.isAi && t.ownerUserId !== null).length;
      if (humanCount >= 10) {
        throw new Error('All 10 franchises are already owned by human players.');
      }

      const target = allTeams.find((t) => t.franchiseId === parsed.data.franchiseId);
      if (!target) throw new Error('Franchise not found in this tournament.');
      if (target.ownerUserId !== null && !target.isAi) {
        throw new Error('That franchise is already owned by another player.');
      }

      const [updated] = await tx
        .update(tournamentTeams)
        .set({ ownerUserId: req.dbUser!.id, isAi: false, joinedAt: new Date() })
        .where(eq(tournamentTeams.id, target.id))
        .returning();

      // Mark invitation accepted if present
      await tx
        .update(tournamentInvitations)
        .set({ status: 'accepted' })
        .where(
          and(
            eq(tournamentInvitations.tournamentId, tid),
            eq(tournamentInvitations.invitedEmail, req.dbUser!.email.toLowerCase()),
          ),
        );

      return updated;
    });

    broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid });
    res.json({ team: joined });
  } catch (err) {
    console.error('Join tournament failed:', err);
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to join tournament.' });
  }
});

// Invite friend by email
app.post('/api/tournaments/:id/invite', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const schema = z.object({ email: z.string().email() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }

    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t || (t.creatorId !== req.dbUser!.id && req.dbUser!.role !== 'admin')) {
      res.status(403).json({ error: 'Only the tournament creator can send invitations.' });
      return;
    }

    const [invite] = await db
      .insert(tournamentInvitations)
      .values({
        tournamentId: tid,
        invitedByUserId: req.dbUser!.id,
        invitedEmail: parsed.data.email.trim().toLowerCase(),
      })
      .returning();

    res.status(201).json({ invite });
  } catch (err) {
    console.error('Invite failed:', err);
    res.status(500).json({ error: 'Failed to create invitation.' });
  }
});

// Host Delete Tournament (Immediate if solo, otherwise requires approval from all active human owners)
app.post('/api/tournaments/:id/delete-request', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }

    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }
    if (t.creatorId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
      res.status(403).json({ error: 'Only the tournament host can request deletion.' });
      return;
    }

    if (req.dbUser!.role === 'admin') {
      broadcastRoom(`tournament:${tid}`, 'tournament_deleted', {
        tournamentId: tid,
        reason: 'Deleted by platform administrator.',
      });
      await db.delete(tournaments).where(eq(tournaments.id, tid));
      res.json({ deleted: true });
      return;
    }

    const humanTeams = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.isAi, false)));
    const humanOwnerIds = Array.from(
      new Set(humanTeams.map((tm) => tm.ownerUserId).filter((id): id is number => id !== null)),
    );
    const otherHumanIds = humanOwnerIds.filter((id) => id !== req.dbUser!.id);

    if (otherHumanIds.length === 0) {
      broadcastRoom(`tournament:${tid}`, 'tournament_deleted', { tournamentId: tid, reason: 'Deleted by host.' });
      await db.delete(tournaments).where(eq(tournaments.id, tid));
      res.json({ deleted: true });
      return;
    }

    const deleteRequest = {
      requestedByUserId: req.dbUser!.id,
      requestedByName: req.dbUser!.displayName,
      requestedAt: new Date().toISOString(),
      approvedUserIds: [req.dbUser!.id],
    };

    await db
      .update(tournaments)
      .set({ deleteRequest, updatedAt: new Date() })
      .where(eq(tournaments.id, tid));

    broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid });
    res.json({ deleted: false, pending: true, deleteRequest });
  } catch (err) {
    console.error('Delete request failed:', err);
    res.status(500).json({ error: 'Failed to request tournament deletion.' });
  }
});

app.post('/api/tournaments/:id/delete-respond', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const approve = req.body?.approve === true;

    const result = await db.transaction(async (tx) => {
      const [t] = await tx.select().from(tournaments).where(eq(tournaments.id, tid)).for('update');
      if (!t) throw new Error('Tournament not found.');
      if (!t.deleteRequest) throw new Error('No active deletion request for this tournament.');

      const humanTeams = await tx
        .select()
        .from(tournamentTeams)
        .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.isAi, false)));
      const requiredUserIds = Array.from(
        new Set(humanTeams.map((tm) => tm.ownerUserId).filter((id): id is number => id !== null)),
      );
      if (!requiredUserIds.includes(t.creatorId)) {
        requiredUserIds.push(t.creatorId);
      }

      if (!requiredUserIds.includes(req.dbUser!.id)) {
        throw new Error('Only participating franchise owners can vote on deletion.');
      }

      if (!approve) {
        await tx
          .update(tournaments)
          .set({ deleteRequest: null, updatedAt: new Date() })
          .where(eq(tournaments.id, tid));
        return { deleted: false, declined: true };
      }

      const approvedSet = new Set(t.deleteRequest.approvedUserIds);
      approvedSet.add(req.dbUser!.id);
      const allApproved = requiredUserIds.every((uid) => approvedSet.has(uid));

      if (allApproved) {
        await tx.delete(tournaments).where(eq(tournaments.id, tid));
        return { deleted: true, declined: false };
      }

      const updatedReq = {
        ...t.deleteRequest,
        approvedUserIds: Array.from(approvedSet),
      };
      await tx
        .update(tournaments)
        .set({ deleteRequest: updatedReq, updatedAt: new Date() })
        .where(eq(tournaments.id, tid));
      return { deleted: false, declined: false, deleteRequest: updatedReq };
    });

    if (result.deleted) {
      broadcastRoom(`tournament:${tid}`, 'tournament_deleted', {
        tournamentId: tid,
        reason: 'Deleted by mutual approval of all franchise owners.',
      });
    } else {
      broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid });
    }
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to record vote.' });
  }
});

// Step 1 of progression: Close Registration & Allocate Remaining Franchises to AI (Review Stage)
app.post('/api/tournaments/:id/close-registration', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }

    await db.transaction(async (tx) => {
      const [t] = await tx.select().from(tournaments).where(eq(tournaments.id, tid)).for('update');
      if (!t) throw new Error('Tournament not found.');
      if (t.creatorId !== req.dbUser!.id) {
        throw new Error('Only the tournament creator can close registration.');
      }
      if (t.status !== 'registration') {
        throw new Error('Registration is already closed.');
      }

      if (t.aiFillEmptyTeams === false) {
        // Human-Only mode: drop all unclaimed franchises so AI does NOT own or handle any team
        const humanTeams = await tx
          .select({ id: tournamentTeams.id })
          .from(tournamentTeams)
          .where(and(eq(tournamentTeams.tournamentId, tid), sql`${tournamentTeams.ownerUserId} IS NOT NULL`));
        if (humanTeams.length < 2) {
          throw new Error('Human-Only mode requires at least 2 human-owned franchises before closing registration.');
        }
        await tx
          .delete(tournamentTeams)
          .where(and(eq(tournamentTeams.tournamentId, tid), sql`${tournamentTeams.ownerUserId} IS NULL`));
      } else {
        // Lock unclaimed franchises as AI controllers
        await tx
          .update(tournamentTeams)
          .set({ isAi: true, ownerUserId: null })
          .where(and(eq(tournamentTeams.tournamentId, tid), sql`${tournamentTeams.ownerUserId} IS NULL`));
      }

      await tx
        .update(tournaments)
        .set({ status: 'review', updatedAt: new Date() })
        .where(eq(tournaments.id, tid));
    });

    broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid, status: 'review' });
    res.json({ status: 'review' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to close registration.' });
  }
});

// Step 2: Creator Confirms AI Allocation -> Opens Retention OR Assigns Official Squads & Launches League!
app.post('/api/tournaments/:id/confirm-allocation', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }

    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }
    if (t.creatorId !== req.dbUser!.id) {
      res.status(403).json({ error: 'Only the tournament creator can confirm progression.' });
      return;
    }
    if (t.status !== 'review') {
      res.status(400).json({ error: 'Tournament is not in allocation review stage.' });
      return;
    }

    if (t.squadMode === 'official_squads') {
      // Assign official default season rosters to all 10 teams & go straight to league!
      await db.transaction(async (tx) => {
        const tTeams = await tx
          .select({ team: tournamentTeams, franchise: franchises })
          .from(tournamentTeams)
          .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
          .where(eq(tournamentTeams.tournamentId, tid));
        const allPlayers = await tx.select().from(players);

        for (const row of tTeams) {
          const teamPlayers = allPlayers.filter((p) => p.defaultFranchiseCode === row.franchise.code);
          for (const p of teamPlayers) {
            await tx
              .insert(tournamentSquadPlayers)
              .values({
                tournamentId: tid,
                teamId: row.team.id,
                playerId: p.id,
                acquisitionType: 'official',
                priceLakhs: p.basePriceLakhs,
              })
              .onConflictDoNothing();
          }
          const sorted = [...teamPlayers].sort((a, b) => b.overallRating - a.overallRating);
          const wk = teamPlayers.find((p) => p.role === 'wicketkeeper') ?? sorted[0];
          await tx
            .update(tournamentTeams)
            .set({
              retentionConfirmed: true,
              captainPlayerId: sorted[0]?.id ?? null,
              keeperPlayerId: wk?.id ?? null,
            })
            .where(eq(tournamentTeams.id, row.team.id));
        }

        await tx.update(tournaments).set({ status: 'league', updatedAt: new Date() }).where(eq(tournaments.id, tid));
      });

      await generateLeagueFixtures(tid);
      generateAiLeagueTrades(tid).catch(() => {});
      broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid, status: 'league' });
      res.json({ status: 'league' });
      return;
    }

    // Mega Auction mode
    if (!t.retentionEnabled || t.maxRetentions === 0) {
      await db
        .update(tournamentTeams)
        .set({ retentionConfirmed: true })
        .where(eq(tournamentTeams.tournamentId, tid));
      await initializeMegaAuction(tid);
      res.json({ status: 'auction' });
      return;
    }

    // Open Retention stage and have AI franchises independently lock their retentions!
    await db.transaction(async (tx) => {
      const tTeams = await tx
        .select({ team: tournamentTeams, franchise: franchises })
        .from(tournamentTeams)
        .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
        .where(eq(tournamentTeams.tournamentId, tid));
      const allPlayers = await tx.select().from(players);

      for (const row of tTeams) {
        if (row.team.isAi && !row.team.retentionConfirmed) {
          const eligible = allPlayers.filter((p) => p.defaultFranchiseCode === row.franchise.code);
          const pickedIds = selectAiRetentions(
            eligible,
            t.maxRetentions,
            t.retentionCostLakhs,
            t.totalPurseLakhs,
          );
          let cost = 0;
          for (let i = 0; i < pickedIds.length; i++) {
            const pCost = t.retentionCostLakhs[i] ?? t.retentionCostLakhs[t.retentionCostLakhs.length - 1] ?? 400;
            cost += pCost;
            await tx
              .insert(tournamentSquadPlayers)
              .values({
                tournamentId: tid,
                teamId: row.team.id,
                playerId: pickedIds[i],
                acquisitionType: 'retained',
                priceLakhs: pCost,
              })
              .onConflictDoNothing();
          }
          await tx
            .update(tournamentTeams)
            .set({
              purseRemainingLakhs: Math.max(0, t.totalPurseLakhs - cost),
              retentionConfirmed: true,
            })
            .where(eq(tournamentTeams.id, row.team.id));
        }
      }

      await tx.update(tournaments).set({ status: 'retention', updatedAt: new Date() }).where(eq(tournaments.id, tid));
    });

    broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid, status: 'retention' });
    res.json({ status: 'retention' });
  } catch (err) {
    console.error('Confirm allocation failed:', err);
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to confirm allocation.' });
  }
});

// ========================
// RETENTION STAGE
// ========================
app.get('/api/tournaments/:id/retention', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }

    const teams = await db
      .select({ team: tournamentTeams, franchise: franchises })
      .from(tournamentTeams)
      .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
      .where(eq(tournamentTeams.tournamentId, tid));

    const myTeam = teams.find((x) => x.team.ownerUserId === req.dbUser!.id);
    const eligiblePlayers = myTeam
      ? await db
          .select()
          .from(players)
          .where(eq(players.defaultFranchiseCode, myTeam.franchise.code))
          .orderBy(desc(players.overallRating))
      : [];

    const retained = await db
      .select({ squad: tournamentSquadPlayers, player: players })
      .from(tournamentSquadPlayers)
      .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
      .where(
        and(
          eq(tournamentSquadPlayers.tournamentId, tid),
          eq(tournamentSquadPlayers.acquisitionType, 'retained'),
        ),
      );

    if (myTeam) {
      markOwnerResponded('retention', tid, myTeam.team.id);
    }

    const takeoverReminders = listRemindersForTournament('retention', tid);

    res.json({
      tournament: t,
      myTeam,
      eligiblePlayers,
      teams,
      retained,
      takeoverReminders,
    });
  } catch (err) {
    console.error('Retention fetch failed:', err);
    res.status(500).json({ error: 'Failed to load retention data.' });
  }
});

app.post('/api/tournaments/:id/retention', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const schema = z.object({ playerIds: z.array(z.number().int().positive()) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid player selection.' });
      return;
    }

    const allConfirmed = await db.transaction(async (tx) => {
      const [t] = await tx.select().from(tournaments).where(eq(tournaments.id, tid)).for('update');
      if (!t || t.status !== 'retention') throw new Error('Retention window is not open.');

      const [myTeam] = await tx
        .select({ team: tournamentTeams, franchise: franchises })
        .from(tournamentTeams)
        .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
        .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
        .limit(1);
      if (!myTeam) throw new Error('You do not own a franchise in this tournament.');
      if (myTeam.team.retentionConfirmed) throw new Error('Your retentions are already locked.');

      const uniqueIds = Array.from(new Set(parsed.data.playerIds));
      if (uniqueIds.length > t.maxRetentions) {
        throw new Error(`Maximum ${t.maxRetentions} players may be retained.`);
      }

      const eligible = await tx
        .select()
        .from(players)
        .where(eq(players.defaultFranchiseCode, myTeam.franchise.code));
      const eligibleSet = new Set(eligible.map((p) => p.id));

      for (const pid of uniqueIds) {
        if (!eligibleSet.has(pid)) throw new Error('All retained players must be eligible from your franchise.');
      }

      let totalCost = 0;
      for (let i = 0; i < uniqueIds.length; i++) {
        const slotCost = t.retentionCostLakhs[i] ?? t.retentionCostLakhs[t.retentionCostLakhs.length - 1] ?? 400;
        totalCost += slotCost;
      }
      if (totalCost > t.totalPurseLakhs) {
        throw new Error('Retention cost exceeds your available franchise purse.');
      }

      for (let i = 0; i < uniqueIds.length; i++) {
        const slotCost = t.retentionCostLakhs[i] ?? t.retentionCostLakhs[t.retentionCostLakhs.length - 1] ?? 400;
        await tx
          .insert(tournamentSquadPlayers)
          .values({
            tournamentId: tid,
            teamId: myTeam.team.id,
            playerId: uniqueIds[i],
            acquisitionType: 'retained',
            priceLakhs: slotCost,
          })
          .onConflictDoNothing();
      }

      await tx
        .update(tournamentTeams)
        .set({
          purseRemainingLakhs: t.totalPurseLakhs - totalCost,
          retentionConfirmed: true,
        })
        .where(eq(tournamentTeams.id, myTeam.team.id));

      markOwnerResponded('retention', tid, myTeam.team.id);

      const allTeams = await tx.select().from(tournamentTeams).where(eq(tournamentTeams.tournamentId, tid));
      return allTeams.every((x) => x.retentionConfirmed);
    });

    if (allConfirmed) {
      clearTournamentPhaseReminders('retention', tid);
      await initializeMegaAuction(tid);
    }
    broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid });
    res.json({ confirmed: true, auctionStarted: allConfirmed });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to lock retentions.' });
  }
});

// Owner responds "I'm Here" to cancel pending 20s AI takeover (Retention or Auction ONLY — NOT matches)
app.post('/api/tournaments/:id/retention/respond', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [myTeam] = await db
      .select({ id: tournamentTeams.id })
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'You do not own a franchise in this tournament.' });
      return;
    }
    markOwnerResponded('retention', tid, myTeam.id);
    broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid, event: 'owner_responded' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record response.' });
  }
});

app.post('/api/tournaments/:id/auction/respond', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [myTeam] = await db
      .select({ id: tournamentTeams.id })
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'You do not own a franchise in this tournament.' });
      return;
    }
    markOwnerResponded('auction', tid, myTeam.id);
    broadcastRoom(`tournament:${tid}`, 'auction_update', { tournamentId: tid, event: 'proxy_sync' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record response.' });
  }
});

app.post('/api/tournaments/:id/reminder/whatsapp', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const schema = z.object({
      teamId: z.number().int().positive(),
      phase: z.enum(['retention', 'auction']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reminder request. Reminders apply to retention and auction only.' });
      return;
    }
    const [t] = await db
      .select({ id: tournaments.id, name: tournaments.name, creatorId: tournaments.creatorId })
      .from(tournaments)
      .where(eq(tournaments.id, tid))
      .limit(1);
    if (!t) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }
    const [target] = await db
      .select({
        id: tournamentTeams.id,
        ownerUserId: tournamentTeams.ownerUserId,
        franchiseCode: franchises.code,
      })
      .from(tournamentTeams)
      .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.id, parsed.data.teamId)))
      .limit(1);
    if (!target) {
      res.status(404).json({ error: 'Team not found.' });
      return;
    }
    if (t.creatorId !== req.dbUser!.id && target.ownerUserId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
      res.status(403).json({ error: 'Only the host or team owner can send a WhatsApp reminder.' });
      return;
    }
    const reminder = await triggerWhatsappTakeoverReminder({
      phase: parsed.data.phase,
      tournamentId: tid,
      tournamentName: t.name,
      teamId: target.id,
      franchiseCode: target.franchiseCode,
      ownerUserId: target.ownerUserId,
      forceResend: true,
    });
    res.json({ reminder });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to send WhatsApp reminder.' });
  }
});

// ========================
// MEGA AUCTION ROUTES
// ========================
app.get('/api/tournaments/:id/auction', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const snap = await getAuctionSnapshot(tid);
    if (!snap) {
      res.status(404).json({ error: 'Auction has not started yet.' });
      return;
    }
    res.json(snap);
  } catch (err) {
    console.error('Auction fetch failed:', err);
    res.status(500).json({ error: 'Failed to load auction state.' });
  }
});

app.post('/api/tournaments/:id/auction/start', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t || t.creatorId !== req.dbUser!.id) {
      res.status(403).json({ error: 'Only the tournament creator can approve and start the Mega Auction.' });
      return;
    }
    const updated = await approveAndStartMegaAuction(tid);
    res.json({ started: true, status: updated.status });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start Mega Auction.' });
  }
});

app.post('/api/tournaments/:id/auction/bid', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only franchise owners in this tournament can place bids.' });
      return;
    }
    const amountLakhs = typeof req.body?.amountLakhs === 'number' ? req.body.amountLakhs : undefined;
    const outcome = await placeAuctionBid(tid, myTeam.id, amountLakhs);
    res.json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Bid rejected.' });
  }
});

app.post('/api/tournaments/:id/auction/pass', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only franchise owners can pass.' });
      return;
    }
    await passAuctionLot(tid, myTeam.id);
    res.json({ passed: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Cannot pass right now.' });
  }
});

app.post('/api/tournaments/:id/auction/hammer', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam && t.creatorId !== req.dbUser!.id) {
      res.status(403).json({ error: 'Only participants can close an expired lot.' });
      return;
    }
    const outcome = await resolveCurrentAuctionLot(tid);
    res.json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to close auction lot.' });
  }
});

// Idempotent client fallback when countdown hits 0s so lots never stall
app.post('/api/tournaments/:id/auction/tick', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const expectedPlayerId =
      typeof req.body?.expectedPlayerId === 'number' && Number.isFinite(req.body.expectedPlayerId)
        ? req.body.expectedPlayerId
        : undefined;
    const outcome = await resolveCurrentAuctionLot(tid, {
      onlyIfExpired: true,
      skipAiCheck: true,
      expectedPlayerId,
    });
    res.json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Auction tick failed.' });
  }
});

app.post('/api/tournaments/:id/auction/fast-forward', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t || t.creatorId !== req.dbUser!.id) {
      res.status(403).json({ error: 'Only the tournament creator can auto-simulate remaining auction lots.' });
      return;
    }
    const count = Math.min(200, Math.max(1, Number(req.body?.lots ?? 15)));
    const processed = await fastForwardAuctionAi(tid, count);
    res.json({ processed });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Auto-auction failed.' });
  }
});

app.post('/api/tournaments/:id/auction/complete', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t || t.creatorId !== req.dbUser!.id) {
      res.status(403).json({ error: 'Only the tournament creator can finalize the auction.' });
      return;
    }
    await completeAuctionAndScheduleLeague(tid);
    res.json({ status: 'league' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to finalize auction.' });
  }
});

// Toggle AI takeover on own franchise
app.post('/api/tournaments/:id/ai-takeover', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const enabled = Boolean(req.body?.enabled);
    const [updated] = await db
      .update(tournamentTeams)
      .set({ aiTakeoverActive: enabled })
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Franchise not found.' });
      return;
    }
    broadcastRoom(`tournament:${tid}`, 'tournament_update', { tournamentId: tid });
    res.json({ team: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to toggle AI management.' });
  }
});

// League chat messages (GET for match room / hub refresh)
app.get('/api/tournaments/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!t) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }
    const [member] = await db
      .select({ id: tournamentTeams.id })
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    const allowed = Boolean(member) || t.creatorId === req.dbUser!.id || req.dbUser!.role === 'admin';
    if (t.visibility === 'private' && !allowed) {
      res.status(403).json({ error: 'Only league participants can view private league chat.' });
      return;
    }
    const rows = await db
      .select({
        id: tournamentMessages.id,
        body: tournamentMessages.body,
        createdAt: tournamentMessages.createdAt,
        userId: tournamentMessages.userId,
        displayName: users.displayName,
      })
      .from(tournamentMessages)
      .innerJoin(users, eq(tournamentMessages.userId, users.id))
      .where(eq(tournamentMessages.tournamentId, tid))
      .orderBy(desc(tournamentMessages.id))
      .limit(80);
    res.json({ messages: rows.reverse(), canPost: allowed });
  } catch (err) {
    console.error('League chat fetch failed:', err);
    res.status(500).json({ error: 'Failed to load league chat.' });
  }
});

// Chat messages inside a tournament
app.post('/api/tournaments/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 500) {
      res.status(400).json({ error: 'Message must be between 1 and 500 characters.' });
      return;
    }

    const [member] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!member && t?.creatorId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
      res.status(403).json({ error: 'Only tournament participants can post chat messages.' });
      return;
    }

    const [msg] = await db
      .insert(tournamentMessages)
      .values({
        tournamentId: tid,
        userId: req.dbUser!.id,
        body,
      })
      .returning();

    const payload = { ...msg, displayName: req.dbUser!.displayName };
    broadcastRoom(`tournament:${tid}`, 'chat_message', payload);

    // Push real-time chat notification to every other owner/host in this tournament
    const leagueTeams = await db
      .select({ ownerUserId: tournamentTeams.ownerUserId })
      .from(tournamentTeams)
      .where(eq(tournamentTeams.tournamentId, tid));
    const recipients = new Set<number>();
    if (t?.creatorId) recipients.add(t.creatorId);
    for (const tm of leagueTeams) {
      if (tm.ownerUserId) recipients.add(tm.ownerUserId);
    }
    recipients.delete(req.dbUser!.id);
    for (const uid of recipients) {
      broadcastUser(uid, 'chat_notification', {
        kind: 'league_chat',
        tournamentId: tid,
        tournamentName: t?.name ?? 'League',
        senderName: req.dbUser!.displayName,
        body: body.slice(0, 140),
        path: `/tournaments/${tid}?tab=chat`,
      });
    }

    res.status(201).json({ message: payload });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send message.' });
  }
});

// ========================
// MATCH LOBBY, TOSS & LIVE ENGINE
// ========================
app.get('/api/matches/:id', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const detail = await getFullMatchDetail(mid);
    if (!detail) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [tournament] = await db
      .select({ id: tournaments.id, name: tournaments.name, creatorId: tournaments.creatorId })
      .from(tournaments)
      .where(eq(tournaments.id, detail.match.tournamentId))
      .limit(1);

    const isHost = Boolean(req.dbUser && tournament && tournament.creatorId === req.dbUser.id);
    const myTeamId = req.dbUser
      ? detail.homeTeam?.team.ownerUserId === req.dbUser.id
        ? detail.homeTeam.team.id
        : detail.awayTeam?.team.ownerUserId === req.dbUser.id
          ? detail.awayTeam.team.id
          : null
      : null;

    const homeIsAi = Boolean(detail.homeTeam && (detail.homeTeam.team.isAi || detail.homeTeam.team.aiTakeoverActive));
    const awayIsAi = Boolean(detail.awayTeam && (detail.awayTeam.team.isAi || detail.awayTeam.team.aiTakeoverActive));
    const isAiVsAi = Boolean(detail.homeTeam && detail.awayTeam && homeIsAi && awayIsAi);
    const isHumanVsAi = Boolean(detail.homeTeam && detail.awayTeam && homeIsAi !== awayIsAi);
    const isMatchOwner = myTeamId !== null;
    const canQuickSim =
      detail.match.status !== 'completed' &&
      ((isAiVsAi && isHost) || (isHumanVsAi && isMatchOwner));
    const canAccessPrivateChat = isMatchOwner || isHost;

    res.json({
      ...detail,
      myTeamId,
      isHost,
      homeIsAi,
      awayIsAi,
      canQuickSim,
      canAccessPrivateChat,
      tournamentName: tournament?.name ?? 'League',
      onlineUserIds: getRoomOnlineUsers(`match:${mid}`),
    });
  } catch (err) {
    console.error('Match fetch failed:', err);
    res.status(500).json({ error: 'Failed to load match.' });
  }
});

// Private Match Chat (strictly match participating owners + host)
app.get('/api/matches/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [t] = await db.select({ creatorId: tournaments.creatorId }).from(tournaments).where(eq(tournaments.id, m.tournamentId)).limit(1);
    const matchTeams = await db
      .select({ id: tournamentTeams.id, ownerUserId: tournamentTeams.ownerUserId })
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), inArray(tournamentTeams.id, [m.homeTeamId ?? -1, m.awayTeamId ?? -1])));

    const isOwner = matchTeams.some((tm) => tm.ownerUserId === req.dbUser!.id);
    const isHost = t?.creatorId === req.dbUser!.id;
    if (!isOwner && !isHost) {
      res.status(403).json({ error: 'Private match chat is restricted to the participating franchise owners and host.' });
      return;
    }

    const rows = await db
      .select({
        id: matchMessages.id,
        body: matchMessages.body,
        createdAt: matchMessages.createdAt,
        userId: matchMessages.userId,
        displayName: users.displayName,
      })
      .from(matchMessages)
      .innerJoin(users, eq(matchMessages.userId, users.id))
      .where(eq(matchMessages.matchId, mid))
      .orderBy(desc(matchMessages.id))
      .limit(80);
    res.json({ messages: rows.reverse() });
  } catch (err) {
    console.error('Match chat fetch failed:', err);
    res.status(500).json({ error: 'Failed to load private match chat.' });
  }
});

app.post('/api/matches/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 500) {
      res.status(400).json({ error: 'Message must be between 1 and 500 characters.' });
      return;
    }

    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [t] = await db.select({ creatorId: tournaments.creatorId }).from(tournaments).where(eq(tournaments.id, m.tournamentId)).limit(1);
    const matchTeams = await db
      .select({ id: tournamentTeams.id, ownerUserId: tournamentTeams.ownerUserId })
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), inArray(tournamentTeams.id, [m.homeTeamId ?? -1, m.awayTeamId ?? -1])));

    const isOwner = matchTeams.some((tm) => tm.ownerUserId === req.dbUser!.id);
    const isHost = t?.creatorId === req.dbUser!.id;
    if (!isOwner && !isHost) {
      res.status(403).json({ error: 'Private match chat is restricted to the participating franchise owners and host.' });
      return;
    }

    const [msg] = await db
      .insert(matchMessages)
      .values({ matchId: mid, userId: req.dbUser!.id, body })
      .returning();

    const allowedUserIds = new Set<number>();
    if (t?.creatorId) allowedUserIds.add(t.creatorId);
    for (const tm of matchTeams) {
      if (tm.ownerUserId) allowedUserIds.add(tm.ownerUserId);
    }

    const payload = { ...msg, displayName: req.dbUser!.displayName };
    broadcastRoomToUsers(`match:${mid}`, allowedUserIds, 'match_chat_message', payload);

    // Push real-time private match chat alert to opposing owner & host
    for (const uid of allowedUserIds) {
      if (uid === req.dbUser!.id) continue;
      broadcastUser(uid, 'chat_notification', {
        kind: 'match_chat',
        matchId: mid,
        tournamentId: m.tournamentId,
        matchNumber: m.matchNumber,
        senderName: req.dbUser!.displayName,
        body: body.slice(0, 140),
        path: `/matches/${mid}`,
      });
    }

    res.status(201).json({ message: payload });
  } catch (err) {
    console.error('Match chat post failed:', err);
    res.status(500).json({ error: 'Failed to send private match message.' });
  }
});

app.post('/api/matches/:id/lineup', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const schema = z.object({
      playingXiIds: z.array(z.number().int().positive()).length(11),
      captainId: z.number().int().positive(),
      keeperId: z.number().int().positive(),
      impactPlayerId: z.number().int().positive().nullable().optional(),
      impactPoolIds: z.array(z.number().int().positive()).max(5).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select exactly 11 players, a captain, a wicketkeeper, and up to 5 Impact Player contenders.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'You do not own a franchise playing in this match.' });
      return;
    }
    await savePlayingXi(mid, myTeam.id, parsed.data);
    res.json({ confirmed: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save Playing XI.' });
  }
});

app.post('/api/matches/:id/ready', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'You are not a franchise owner in this match.' });
      return;
    }
    const ready = Boolean(req.body?.ready);
    const outcome = await setMatchReady(mid, myTeam.id, ready);
    res.json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to mark ready.' });
  }
});

app.post('/api/matches/:id/toss-decision', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const decision = req.body?.decision;
    if (decision !== 'bat' && decision !== 'bowl') {
      res.status(400).json({ error: 'Decision must be bat or bowl.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only the toss-winning franchise owner can decide.' });
      return;
    }
    await submitTossDecision(mid, myTeam.id, decision);
    res.json({ started: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save toss decision.' });
  }
});

app.post('/api/matches/:id/openers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    const strikerId = Number(req.body?.strikerId);
    const nonStrikerId = Number(req.body?.nonStrikerId);
    if (!mid || !Number.isInteger(strikerId) || !Number.isInteger(nonStrikerId) || strikerId <= 0 || nonStrikerId <= 0) {
      res.status(400).json({ error: 'Select two valid opening batters.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only the batting franchise owner can pick openers.' });
      return;
    }
    await selectOpeners(mid, myTeam.id, strikerId, nonStrikerId);
    res.json({ selected: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to select openers.' });
  }
});

app.post('/api/matches/:id/auto-sim', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const enabled = Boolean(req.body?.enabled);
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam || (myTeam.id !== m.homeTeamId && myTeam.id !== m.awayTeamId)) {
      res.status(403).json({ error: 'Only a participating franchise owner can toggle auto-simulation.' });
      return;
    }
    await toggleAutoSimDecisions(mid, myTeam.id, enabled);
    res.json({ autoSim: enabled });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to toggle decision simulation.' });
  }
});

app.post('/api/matches/:id/impact-sub', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    const playerOutId = Number(req.body?.playerOutId);
    const playerInId = Number(req.body?.playerInId);
    if (!mid || !Number.isInteger(playerOutId) || !Number.isInteger(playerInId) || playerOutId <= 0 || playerInId <= 0) {
      res.status(400).json({ error: 'Select both the player going out and the Impact Sub coming in.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam || (myTeam.id !== m.homeTeamId && myTeam.id !== m.awayTeamId)) {
      res.status(403).json({ error: 'Only a participating franchise owner can substitute an Impact Player.' });
      return;
    }
    await useImpactPlayer(mid, myTeam.id, playerOutId, playerInId);
    res.json({ substituted: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to apply Impact Player substitution.' });
  }
});

app.post('/api/matches/:id/next-batter', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    const playerId = Number(req.body?.playerId);
    if (!mid || !Number.isInteger(playerId) || playerId <= 0) {
      res.status(400).json({ error: 'Select a valid batter.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only the batting franchise owner can pick the next batter.' });
      return;
    }
    await selectNextBatter(mid, myTeam.id, playerId);
    res.json({ selected: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to select batter.' });
  }
});

app.post('/api/matches/:id/next-bowler', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    const playerId = Number(req.body?.playerId);
    if (!mid || !Number.isInteger(playerId) || playerId <= 0) {
      res.status(400).json({ error: 'Select a valid bowler.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only the bowling franchise owner can pick the next bowler.' });
      return;
    }
    await selectNextBowler(mid, myTeam.id, playerId);
    res.json({ selected: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to select bowler.' });
  }
});

app.post('/api/matches/:id/auto-pick-bowler', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only the bowling franchise owner can auto-pick the next bowler.' });
      return;
    }
    const bowlerId = await autoPickNextBowler(mid, myTeam.id);
    res.json({ bowlerId });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to auto-pick bowler.' });
  }
});

app.post('/api/matches/:id/field', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const fieldPlacementSchema = z.object({
      preset: z.enum(['attacking', 'balanced', 'defensive']),
      slots: z
        .array(
          z.object({
            id: z.string().min(1).max(30),
            label: z.string().min(1).max(40),
            ring: z.enum(['in', 'out']),
            angleDeg: z.number().min(0).max(360),
          }),
        )
        .length(9),
    });
    const bodySchema = z.object({
      fieldSetting: z.enum(['attacking', 'balanced', 'defensive']).optional(),
      fieldPlacement: fieldPlacementSchema.optional(),
    });
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success || (!parsed.data.fieldSetting && !parsed.data.fieldPlacement)) {
      res.status(400).json({ error: 'Provide a valid field setting or placement.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only the bowling franchise owner can change field placement.' });
      return;
    }
    await updateFieldSetting(mid, myTeam.id, parsed.data);
    res.json({ updated: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update field setting.' });
  }
});

app.post('/api/matches/:id/bowl', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam || (myTeam.id !== m.homeTeamId && myTeam.id !== m.awayTeamId)) {
      res.status(403).json({ error: 'Only the participating franchise owners can advance play.' });
      return;
    }
    const outcome = await stepOneDelivery(mid, { allowAiResolvePending: false });
    res.json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to simulate delivery.' });
  }
});

// Mutually approved Skip Over / Skip Innings
app.post('/api/matches/:id/skip-request', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    const mode = req.body?.mode;
    if (!mid || (mode !== 'over' && mode !== 'innings')) {
      res.status(400).json({ error: 'Mode must be over or innings.' });
      return;
    }

    let autoApproved = false;
    await db.transaction(async (tx) => {
      const [m] = await tx.select().from(matches).where(eq(matches.id, mid)).for('update');
      if (!m || !m.liveState) throw new Error('Match is not active.');

      const [myTeam] = await tx
        .select()
        .from(tournamentTeams)
        .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
        .limit(1);
      if (!myTeam || (myTeam.id !== m.homeTeamId && myTeam.id !== m.awayTeamId)) {
        throw new Error('Only match owners can request a skip.');
      }

      const otherTeamId = myTeam.id === m.homeTeamId ? m.awayTeamId! : m.homeTeamId!;
      const [otherTeam] = await tx.select().from(tournamentTeams).where(eq(tournamentTeams.id, otherTeamId)).limit(1);

      if (otherTeam && (otherTeam.isAi || otherTeam.aiTakeoverActive)) {
        autoApproved = true;
        return;
      }

      const state = structuredClone(m.liveState);
      state.skipRequest = {
        requestedByTeamId: myTeam.id,
        requestedByUserId: req.dbUser!.id,
        mode,
        createdAt: new Date().toISOString(),
      };
      await tx.update(matches).set({ liveState: state, updatedAt: new Date() }).where(eq(matches.id, mid));
    });

    if (autoApproved) {
      const skipRes = await executeSkip(mid, mode);
      res.json({ approved: true, autoApproved: true, ...skipRes });
      return;
    }

    broadcastRoom(`match:${mid}`, 'match_update', { matchId: mid });
    res.json({ requested: true, waitingForOpponent: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to request skip.' });
  }
});

app.post('/api/matches/:id/skip-respond', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    const approve = Boolean(req.body?.approve);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }

    let modeToRun: 'over' | 'innings' | null = null;
    await db.transaction(async (tx) => {
      const [m] = await tx.select().from(matches).where(eq(matches.id, mid)).for('update');
      if (!m || !m.liveState?.skipRequest) throw new Error('No pending skip request.');

      const [myTeam] = await tx
        .select()
        .from(tournamentTeams)
        .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
        .limit(1);
      if (!myTeam || (myTeam.id !== m.homeTeamId && myTeam.id !== m.awayTeamId)) {
        throw new Error('Only the opposing franchise owner can respond.');
      }
      if (m.liveState.skipRequest.requestedByTeamId === myTeam.id) {
        throw new Error('Waiting for the opposing owner to respond.');
      }

      const state = structuredClone(m.liveState);
      if (approve) modeToRun = state.skipRequest!.mode;
      state.skipRequest = null;
      await tx.update(matches).set({ liveState: state, updatedAt: new Date() }).where(eq(matches.id, mid));
    });

    if (modeToRun) {
      const skipRes = await executeSkip(mid, modeToRun);
      res.json({ approved: true, ...skipRes });
      return;
    }

    broadcastRoom(`match:${mid}`, 'match_update', { matchId: mid });
    res.json({ approved: false });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to respond to skip request.' });
  }
});

// Quick Sim AI:
// - Human vs AI -> only the human franchise owner in that match
// - AI vs AI    -> only the tournament host (creator)
// - Human vs Human -> not permitted
app.post('/api/matches/:id/sim-ai', requireAuth, async (req: AuthRequest, res) => {
  try {
    const mid = parseId(req.params.id);
    if (!mid) {
      res.status(400).json({ error: 'Invalid match ID.' });
      return;
    }
    const [m] = await db.select().from(matches).where(eq(matches.id, mid)).limit(1);
    if (!m) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    if (m.status === 'completed') {
      res.status(400).json({ error: 'This match is already completed.' });
      return;
    }
    const [t] = await db.select({ creatorId: tournaments.creatorId }).from(tournaments).where(eq(tournaments.id, m.tournamentId)).limit(1);
    const matchTeams = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, m.tournamentId), inArray(tournamentTeams.id, [m.homeTeamId ?? -1, m.awayTeamId ?? -1])));
    const home = matchTeams.find((tm) => tm.id === m.homeTeamId);
    const away = matchTeams.find((tm) => tm.id === m.awayTeamId);
    if (!home || !away) {
      res.status(400).json({ error: 'Both teams must be assigned before simulating.' });
      return;
    }
    const homeIsAi = home.isAi || home.aiTakeoverActive;
    const awayIsAi = away.isAi || away.aiTakeoverActive;

    if (!homeIsAi && !awayIsAi) {
      res.status(403).json({ error: 'Quick Sim AI is not available for Human vs Human matches.' });
      return;
    }
    if (homeIsAi && awayIsAi) {
      if (t?.creatorId !== req.dbUser!.id) {
        res.status(403).json({ error: 'Only the tournament host can Quick Sim AI vs AI matches.' });
        return;
      }
    } else {
      const myTeamIsHome = home.ownerUserId === req.dbUser!.id && !homeIsAi;
      const myTeamIsAway = away.ownerUserId === req.dbUser!.id && !awayIsAi;
      if (!myTeamIsHome && !myTeamIsAway) {
        res.status(403).json({ error: 'Only the participating human team owner can Quick Sim against AI.' });
        return;
      }
    }

    await simulateFullAiMatch(mid);
    res.json({ simulated: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to simulate match.' });
  }
});

// ========================
// TOURNAMENT STATISTICS (Orange / Purple Cap — Simulated Stats Strictly Separate!)
// ========================
app.get('/api/tournaments/:id/stats', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const rows = await db
      .select({
        playerId: players.id,
        playerName: players.name,
        role: players.role,
        country: players.country,
        isOverseas: players.isOverseas,
        franchiseCode: franchises.code,
        franchiseColor: franchises.primaryColor,
        matches: sql<number>`count(distinct ${playerMatchStats.matchId})::int`,
        runs: sql<number>`sum(${playerMatchStats.runsScored})::int`,
        ballsFaced: sql<number>`sum(${playerMatchStats.ballsFaced})::int`,
        fours: sql<number>`sum(${playerMatchStats.fours})::int`,
        sixes: sql<number>`sum(${playerMatchStats.sixes})::int`,
        wickets: sql<number>`sum(${playerMatchStats.wickets})::int`,
        ballsBowled: sql<number>`sum(${playerMatchStats.ballsBowled})::int`,
        runsConceded: sql<number>`sum(${playerMatchStats.runsConceded})::int`,
      })
      .from(playerMatchStats)
      .innerJoin(players, eq(playerMatchStats.playerId, players.id))
      .innerJoin(tournamentTeams, eq(playerMatchStats.teamId, tournamentTeams.id))
      .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
      .where(eq(playerMatchStats.tournamentId, tid))
      .groupBy(players.id, players.name, players.role, players.country, players.isOverseas, franchises.code, franchises.primaryColor);

    const batting = [...rows]
      .filter((r) => r.runs > 0)
      .sort((a, b) => b.runs - a.runs)
      .slice(0, 20)
      .map((r) => ({
        ...r,
        strikeRate: r.ballsFaced > 0 ? Number(((r.runs / r.ballsFaced) * 100).toFixed(1)) : 0,
      }));

    const bowling = [...rows]
      .filter((r) => r.wickets > 0 || r.ballsBowled > 0)
      .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
      .slice(0, 20)
      .map((r) => ({
        ...r,
        economy: r.ballsBowled > 0 ? Number((r.runsConceded / (r.ballsBowled / 6)).toFixed(2)) : 0,
      }));

    // Championship Awards: Orange Cap, Purple Cap, Best Strike Rate, Best Economy
    const allBatWithSr = rows
      .filter((r) => r.ballsFaced > 0)
      .map((r) => ({
        ...r,
        strikeRate: Number(((r.runs / r.ballsFaced) * 100).toFixed(1)),
      }));
    const srQualified = allBatWithSr.filter((r) => r.ballsFaced >= 12);
    const bestStrikeRate =
      (srQualified.length > 0 ? srQualified : allBatWithSr).sort((a, b) => b.strikeRate - a.strikeRate || b.runs - a.runs)[0] ?? null;

    const allBowlWithEcon = rows
      .filter((r) => r.ballsBowled > 0)
      .map((r) => ({
        ...r,
        economy: Number((r.runsConceded / (r.ballsBowled / 6)).toFixed(2)),
      }));
    const econQualified = allBowlWithEcon.filter((r) => r.ballsBowled >= 12);
    const bestEconomy =
      (econQualified.length > 0 ? econQualified : allBowlWithEcon).sort((a, b) => a.economy - b.economy || b.wickets - a.wickets)[0] ?? null;

    const playerOfTheTournament =
      [...rows]
        .filter((r) => r.runs > 0 || r.wickets > 0 || r.ballsFaced > 0 || r.ballsBowled > 0)
        .map((r) => {
          const strikeRate = r.ballsFaced > 0 ? Number(((r.runs / r.ballsFaced) * 100).toFixed(1)) : 0;
          const economy = r.ballsBowled > 0 ? Number((r.runsConceded / (r.ballsBowled / 6)).toFixed(2)) : 0;
          const srBonus = r.ballsFaced >= 12 ? Math.max(0, Math.round((strikeRate - 120) / 10)) : 0;
          const econBonus = r.ballsBowled >= 12 ? Math.max(0, Math.round((8.5 - economy) * 4)) : 0;
          const mvpPoints = r.runs + r.fours + r.sixes * 2 + r.wickets * 25 + srBonus + econBonus;
          return {
            playerId: r.playerId,
            playerName: r.playerName,
            role: r.role,
            franchiseCode: r.franchiseCode,
            matches: r.matches,
            runs: r.runs,
            ballsFaced: r.ballsFaced,
            fours: r.fours,
            sixes: r.sixes,
            strikeRate,
            wickets: r.wickets,
            ballsBowled: r.ballsBowled,
            runsConceded: r.runsConceded,
            economy,
            mvpPoints,
          };
        })
        .sort(
          (a, b) =>
            b.mvpPoints - a.mvpPoints ||
            b.runs + b.wickets * 20 - (a.runs + a.wickets * 20) ||
            b.matches - a.matches,
        )[0] ?? null;

    const awards = {
      orangeCap: batting[0] ?? null,
      purpleCap: bowling[0] ?? null,
      bestStrikeRate,
      bestEconomy,
      playerOfTheTournament,
    };

    res.json({ batting, bowling, awards });
  } catch (err) {
    console.error('Stats fetch failed:', err);
    res.status(500).json({ error: 'Failed to load tournament statistics.' });
  }
});

// ========================
// LIVE PLAYER TRADING (League Stage Only — Closed in Playoffs!)
// ========================
app.get('/api/notifications/trades', requireAuth, async (req: AuthRequest, res) => {
  try {
    const result = await listPendingTradeNotificationsForUser(req.dbUser!.id);
    res.json(result);
  } catch (err) {
    console.error('Trade notifications failed:', err);
    res.status(500).json({ error: 'Failed to load trade notifications.' });
  }
});

// Comprehensive live reminders: match turns, active auctions, and pending invites
app.get('/api/notifications/reminders', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.dbUser!.id;
    const userEmail = (req.dbUser!.email ?? '').toLowerCase();

    const [tradeData, myTeamRows, inviteRows] = await Promise.all([
      listPendingTradeNotificationsForUser(uid),
      db
        .select({
          teamId: tournamentTeams.id,
          tournamentId: tournamentTeams.tournamentId,
          tournamentName: tournaments.name,
          tournamentStatus: tournaments.status,
          franchiseCode: franchises.code,
        })
        .from(tournamentTeams)
        .innerJoin(tournaments, eq(tournamentTeams.tournamentId, tournaments.id))
        .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
        .where(eq(tournamentTeams.ownerUserId, uid)),
      userEmail
        ? db
            .select({
              id: tournamentInvitations.id,
              tournamentId: tournamentInvitations.tournamentId,
              tournamentName: tournaments.name,
              inviteCode: tournaments.inviteCode,
            })
            .from(tournamentInvitations)
            .innerJoin(tournaments, eq(tournamentInvitations.tournamentId, tournaments.id))
            .where(and(eq(tournamentInvitations.invitedEmail, userEmail), eq(tournamentInvitations.status, 'pending')))
            .limit(10)
        : Promise.resolve([]),
    ]);

    const reminders: Array<{
      key: string;
      kind: 'match_turn' | 'auction_live' | 'invite' | 'retention';
      priority: 'urgent' | 'normal';
      title: string;
      body: string;
      path: string;
      tournamentName: string;
    }> = [];

    if (myTeamRows.length > 0) {
      const myTeamIds = new Set(myTeamRows.map((t) => t.teamId));
      const tIds = Array.from(new Set(myTeamRows.map((t) => t.tournamentId)));
      const tMeta = new Map(myTeamRows.map((t) => [t.tournamentId, t]));

      // Active auctions reminder
      for (const row of myTeamRows) {
        if (row.tournamentStatus === 'auction') {
          reminders.push({
            key: `auction-${row.tournamentId}`,
            kind: 'auction_live',
            priority: 'urgent',
            title: `Live Auction · ${row.franchiseCode}`,
            body: `Mega Auction is active in ${row.tournamentName}. Place your bids before the timer hits zero!`,
            path: `/tournaments/${row.tournamentId}?tab=auction`,
            tournamentName: row.tournamentName,
          });
        } else if (row.tournamentStatus === 'retention') {
          reminders.push({
            key: `retention-${row.tournamentId}`,
            kind: 'retention',
            priority: 'normal',
            title: `Retention Window · ${row.franchiseCode}`,
            body: `Lock your retained players in ${row.tournamentName} so the auction can begin.`,
            path: `/tournaments/${row.tournamentId}?tab=retention`,
            tournamentName: row.tournamentName,
          });
        }
      }

      // Live match action turns (toss / openers / batter / bowler)
      const activeMatches = await db
        .select({
          id: matches.id,
          tournamentId: matches.tournamentId,
          matchNumber: matches.matchNumber,
          homeTeamId: matches.homeTeamId,
          awayTeamId: matches.awayTeamId,
          status: matches.status,
          liveState: matches.liveState,
          tossWinnerTeamId: matches.tossWinnerTeamId,
        })
        .from(matches)
        .where(and(inArray(matches.tournamentId, tIds), inArray(matches.status, ['in_progress', 'toss'])));

      for (const m of activeMatches) {
        const isMine = (m.homeTeamId && myTeamIds.has(m.homeTeamId)) || (m.awayTeamId && myTeamIds.has(m.awayTeamId));
        if (!isMine) continue;
        const meta = tMeta.get(m.tournamentId);
        const state = m.liveState as {
          pendingDecision?: { type?: string; teamId?: number } | null;
        } | null;

        if (m.status === 'toss' && m.tossWinnerTeamId && myTeamIds.has(m.tossWinnerTeamId)) {
          reminders.push({
            key: `match-toss-${m.id}`,
            kind: 'match_turn',
            priority: 'urgent',
            title: `Your Toss Call · Match ${m.matchNumber}`,
            body: `You won the toss in ${meta?.tournamentName ?? 'League'}! Choose Bat or Bowl now.`,
            path: `/matches/${m.id}`,
            tournamentName: meta?.tournamentName ?? 'League',
          });
        } else if (state?.pendingDecision?.teamId && myTeamIds.has(state.pendingDecision.teamId)) {
          const decisionLabel =
            state.pendingDecision.type === 'bowler'
              ? 'Select your next bowler'
              : state.pendingDecision.type === 'batter'
                ? 'Send in your next batter'
                : state.pendingDecision.type === 'openers'
                  ? 'Pick your opening pair'
                  : 'Make your match call';
          reminders.push({
            key: `match-turn-${m.id}-${state.pendingDecision.type ?? 'call'}`,
            kind: 'match_turn',
            priority: 'urgent',
            title: `Your Turn · Match ${m.matchNumber}`,
            body: `${decisionLabel} in ${meta?.tournamentName ?? 'League'} — match is waiting on you.`,
            path: `/matches/${m.id}`,
            tournamentName: meta?.tournamentName ?? 'League',
          });
        }
      }
    }

    for (const inv of inviteRows) {
      reminders.push({
        key: `invite-${inv.id}`,
        kind: 'invite',
        priority: 'normal',
        title: `League Invite · ${inv.tournamentName}`,
        body: `You were invited to join with code ${inv.inviteCode}. Claim your franchise before slots fill!`,
        path: `/tournaments/${inv.tournamentId}?code=${encodeURIComponent(inv.inviteCode)}`,
        tournamentName: inv.tournamentName,
      });
    }

    res.json({
      incoming: tradeData.incoming,
      recent: tradeData.recent,
      reminders,
    });
  } catch (err) {
    console.error('Reminders failed:', err);
    res.status(500).json({ error: 'Failed to load reminders.' });
  }
});

// Direct downloadable standalone POWERPLAY Web App file (works across Windows, Mac, Linux, Android)
app.get('/api/download/powerplay-app.html', (req, res) => {
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const proto = rawProto === 'http' ? 'http' : 'https';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  const host = /^[a-zA-Z0-9.:-]+$/.test(rawHost) ? rawHost : 'localhost:3000';
  const appUrl = (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)
    ? process.env.APP_URL.replace(/\/$/, '')
    : `${proto}://${host}`);
  const safeAppUrl = appUrl.replace(/[&"'<>]/g, (ch) => ({ '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' }[ch]!));
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#0E1629" />
  <title>POWERPLAY App</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: radial-gradient(ellipse at 20% 0%, rgba(34,211,238,0.18), transparent 55%),
                  radial-gradient(ellipse at 85% 100%, rgba(16,185,129,0.16), transparent 55%),
                  #0E1629;
      color: #F1F5F9;
      font-family: system-ui, -apple-system, Segoe UI, sans-serif;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: rgba(20, 32, 56, 0.92);
      border: 1px solid rgba(34, 211, 238, 0.35);
      border-radius: 18px;
      padding: 32px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .badge {
      width: 64px; height: 64px; margin: 0 auto 16px;
      border-radius: 16px;
      background: linear-gradient(135deg, #06B6D4, #10B981);
      display: flex; align-items: center; justify-content: center;
      font-weight: 900; font-size: 26px; color: #0B1220;
      box-shadow: 0 0 28px rgba(34, 211, 238, 0.4);
    }
    h1 { font-size: 26px; letter-spacing: 0.04em; margin-bottom: 8px; }
    p { font-size: 14px; color: #94A3B8; line-height: 1.55; margin-bottom: 22px; }
    .btn {
      display: block; width: 100%; padding: 14px 20px; border-radius: 12px;
      background: linear-gradient(135deg, #06B6D4, #10B981);
      color: #0B1220; font-weight: 800; font-size: 15px; text-decoration: none;
      margin-bottom: 12px;
    }
    .btn-sec {
      display: block; width: 100%; padding: 12px 20px; border-radius: 12px;
      border: 1px solid rgba(34, 211, 238, 0.35);
      color: #CBD5E1; font-weight: 600; font-size: 13px; text-decoration: none;
    }
    .note { font-size: 11px; color: #64748B; margin-top: 16px; margin-bottom: 0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">PP</div>
    <h1>POWERPLAY</h1>
    <p>Standalone IPL Franchise Cricket Simulator launcher. Opening your live league hub automatically...</p>
    <a class="btn" href="${safeAppUrl}?install=1">Launch &amp; Install POWERPLAY</a>
    <a class="btn-sec" href="${safeAppUrl}">Open Directly</a>
    <p class="note">Saved locally for instant access. Requires internet for live multiplayer auctions and matches.</p>
  </div>
  <script>
    setTimeout(function () {
      window.location.href = "${safeAppUrl}";
    }, 900);
  </script>
</body>
</html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="POWERPLAY-App.html"');
  res.send(html);
});

app.get('/api/tournaments/:id/trades', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [trades, tradeWindow] = await Promise.all([
      listTournamentTrades(tid),
      getTradeWindowState(tid),
    ]);
    res.json({ trades, tradeWindow });
  } catch (err) {
    console.error('Trades list failed:', err);
    res.status(500).json({ error: 'Failed to load player trades.' });
  }
});

app.post('/api/tournaments/:id/trades/window', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [tournament] = await db
      .select({ id: tournaments.id, creatorId: tournaments.creatorId })
      .from(tournaments)
      .where(eq(tournaments.id, tid))
      .limit(1);
    if (!tournament) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }
    if (tournament.creatorId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
      res.status(403).json({ error: 'Only the tournament host can close or reopen the trade window.' });
      return;
    }
    const parsed = z.object({ closed: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Specify closed as true or false.' });
      return;
    }
    const tradeWindow = await setTradeWindowClosedByHost(tid, parsed.data.closed);
    res.json({ tradeWindow });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update trade window.' });
  }
});

app.post('/api/tournaments/:id/trades', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const schema = z.object({
      toTeamId: z.number().int().positive(),
      offeredPlayerIds: z.array(z.number().int().positive()).min(1).max(2),
      requestedPlayerIds: z.array(z.number().int().positive()).min(1).max(2),
      cashDiffLakhs: z.number().int().min(-2000).max(2000).optional(),
      message: z.string().max(240).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select 1–2 players to offer and 1–2 players to request.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, tid), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'You must own a franchise in this tournament to propose trades.' });
      return;
    }
    const outcome = await proposePlayerTrade({
      tournamentId: tid,
      fromTeamId: myTeam.id,
      toTeamId: parsed.data.toTeamId,
      offeredPlayerIds: parsed.data.offeredPlayerIds,
      requestedPlayerIds: parsed.data.requestedPlayerIds,
      cashDiffLakhs: parsed.data.cashDiffLakhs,
      message: parsed.data.message,
      initiatedBy: 'human',
    });
    res.status(201).json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to propose trade.' });
  }
});

app.post('/api/tournaments/:id/trades/ai-tick', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const outcome = await generateAiLeagueTrades(tid);
    res.json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate AI trades.' });
  }
});

app.post('/api/trades/:id/respond', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tradeId = parseId(req.params.id);
    if (!tradeId) {
      res.status(400).json({ error: 'Invalid trade ID.' });
      return;
    }
    const approve = req.body?.approve === true;
    const [trade] = await db.select().from(playerTrades).where(eq(playerTrades.id, tradeId)).limit(1);
    if (!trade) {
      res.status(404).json({ error: 'Trade not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, trade.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only the receiving franchise owner can respond to this trade.' });
      return;
    }
    const outcome = await respondToTrade(tradeId, myTeam.id, approve);
    res.json(outcome);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to respond to trade.' });
  }
});

app.post('/api/trades/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tradeId = parseId(req.params.id);
    if (!tradeId) {
      res.status(400).json({ error: 'Invalid trade ID.' });
      return;
    }
    const [trade] = await db.select().from(playerTrades).where(eq(playerTrades.id, tradeId)).limit(1);
    if (!trade) {
      res.status(404).json({ error: 'Trade not found.' });
      return;
    }
    const [myTeam] = await db
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.tournamentId, trade.tournamentId), eq(tournamentTeams.ownerUserId, req.dbUser!.id)))
      .limit(1);
    if (!myTeam) {
      res.status(403).json({ error: 'Only the proposing franchise owner can cancel this trade.' });
      return;
    }
    const cancelled = await cancelTrade(tradeId, myTeam.id);
    res.json({ trade: cancelled });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to cancel trade.' });
  }
});

// ========================
// REPORTS & ADMIN
// ========================
app.post('/api/reports', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      tournamentId: z.number().int().positive().optional(),
      reason: z.string().min(5).max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a clear reason for your report.' });
      return;
    }
    const [r] = await db
      .insert(reports)
      .values({
        reporterUserId: req.dbUser!.id,
        tournamentId: parsed.data.tournamentId ?? null,
        reason: parsed.data.reason.trim(),
      })
      .returning();
    res.status(201).json({ report: r });
  } catch (err) {
    res.status(500).json({ error: 'Failed to submit report.' });
  }
});

app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const [userList, userCountRows, reportList, allTournaments, allTeams, allFranchises, allMatches, pCount] = await Promise.all([
      db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          displayName: users.displayName,
          role: users.role,
          totalPlaySeconds: users.totalPlaySeconds,
          lastActiveAt: users.lastActiveAt,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(desc(users.lastActiveAt), desc(users.id))
        .limit(500),
      db.select({ count: sql<number>`count(*)::int` }).from(users),
      db.select().from(reports).orderBy(desc(reports.id)).limit(50),
      db.select().from(tournaments).orderBy(desc(tournaments.updatedAt)),
      db.select().from(tournamentTeams),
      db.select().from(franchises),
      db.select().from(matches),
      db.select({ count: sql<number>`count(*)::int` }).from(players),
    ]);

    const userMap = new Map(userList.map((u) => [u.id, u]));
    // Load any missing users referenced by teams or tournament creators
    const neededUserIds = new Set<number>();
    for (const t of allTournaments) if (!userMap.has(t.creatorId)) neededUserIds.add(t.creatorId);
    for (const tm of allTeams) if (tm.ownerUserId && !userMap.has(tm.ownerUserId)) neededUserIds.add(tm.ownerUserId);
    if (neededUserIds.size > 0) {
      const extraUsers = await db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          displayName: users.displayName,
          role: users.role,
          totalPlaySeconds: users.totalPlaySeconds,
          lastActiveAt: users.lastActiveAt,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(inArray(users.id, Array.from(neededUserIds)));
      for (const u of extraUsers) userMap.set(u.id, u);
    }

    const franchiseMap = new Map(allFranchises.map((f) => [f.id, f]));
    const teamMap = new Map(allTeams.map((tm) => [tm.id, tm]));
    const tournamentMap = new Map(allTournaments.map((t) => [t.id, t]));
    const globalOnlineSet = new Set(getGlobalOnlineUserIds());
    const now = Date.now();

    // Compute per-user league count & matches played from tournament teams
    const userTournamentsMap = new Map<number, Set<number>>();
    const userMatchesMap = new Map<number, number>();
    for (const tm of allTeams) {
      if (!tm.ownerUserId) continue;
      if (!userTournamentsMap.has(tm.ownerUserId)) userTournamentsMap.set(tm.ownerUserId, new Set());
      userTournamentsMap.get(tm.ownerUserId)!.add(tm.tournamentId);
      userMatchesMap.set(tm.ownerUserId, (userMatchesMap.get(tm.ownerUserId) ?? 0) + tm.played);
    }

    const enrichedUsers = userList.map((u) => {
      const lastActiveMs = u.lastActiveAt ? new Date(u.lastActiveAt).getTime() : 0;
      const recentlyActive = lastActiveMs > 0 && now - lastActiveMs < 2 * 60 * 1000;
      return {
        id: u.id,
        username: u.username,
        email: u.email,
        displayName: u.displayName,
        role: u.role,
        totalPlaySeconds: u.totalPlaySeconds ?? 0,
        lastActiveAt: u.lastActiveAt,
        createdAt: u.createdAt,
        online: globalOnlineSet.has(u.id) || recentlyActive,
        tournamentsJoined: userTournamentsMap.get(u.id)?.size ?? 0,
        matchesPlayed: userMatchesMap.get(u.id) ?? 0,
      };
    });

    const activeMatches = allMatches
      .filter((m) => m.status === 'lobby' || m.status === 'toss' || m.status === 'in_progress')
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .map((m) => {
        const home = m.homeTeamId ? teamMap.get(m.homeTeamId) : null;
        const away = m.awayTeamId ? teamMap.get(m.awayTeamId) : null;
        const homeFranchise = home ? franchiseMap.get(home.franchiseId) : null;
        const awayFranchise = away ? franchiseMap.get(away.franchiseId) : null;
        const onlineIds = new Set(getRoomOnlineUsers(`match:${m.id}`));
        const owners = [home, away]
          .filter((tm): tm is NonNullable<typeof tm> => Boolean(tm && !tm.isAi && tm.ownerUserId))
          .map((tm) => {
            const u = userMap.get(tm.ownerUserId!);
            const f = franchiseMap.get(tm.franchiseId);
            return {
              userId: tm.ownerUserId!,
              username: u?.username ?? 'unknown',
              email: u?.email ?? 'unknown',
              displayName: u?.displayName ?? 'Owner',
              franchiseCode: f?.code ?? 'TEAM',
              online: onlineIds.has(tm.ownerUserId!) || globalOnlineSet.has(tm.ownerUserId!),
            };
          });
        const updatedMs = new Date(m.updatedAt).getTime();
        return {
          id: m.id,
          tournamentId: m.tournamentId,
          tournamentName: tournamentMap.get(m.tournamentId)?.name ?? `Tournament #${m.tournamentId}`,
          matchNumber: m.matchNumber,
          stage: m.stage,
          status: m.status,
          homeCode: homeFranchise?.code ?? 'TBD',
          awayCode: awayFranchise?.code ?? 'TBD',
          homeScoreText: m.homeScoreText,
          awayScoreText: m.awayScoreText,
          updatedAt: m.updatedAt,
          elapsedSeconds: Math.max(0, Math.floor((now - updatedMs) / 1000)),
          owners,
        };
      });

    const allTournamentRows = [...allTournaments]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((t) => {
        const creator = userMap.get(t.creatorId);
        const tTeams = allTeams.filter((tm) => tm.tournamentId === t.id);
        const tMatches = allMatches.filter((m) => m.tournamentId === t.id);
        const completedMatches = tMatches.filter((m) => m.status === 'completed').length;
        const humanCount = tTeams.filter((tm) => !tm.isAi && tm.ownerUserId !== null).length;
        const champTeam = t.championTeamId ? teamMap.get(t.championTeamId) : null;
        const champFranchise = champTeam ? franchiseMap.get(champTeam.franchiseId) : null;
        return {
          id: t.id,
          name: t.name,
          visibility: t.visibility,
          status: t.status,
          season: t.season,
          creatorUsername: creator?.username ?? 'unknown',
          creatorEmail: creator?.email ?? 'unknown',
          creatorName: creator?.displayName ?? 'Host',
          humanCount,
          completedMatches,
          totalMatches: tMatches.length,
          championCode: champFranchise?.code ?? null,
          championName: champFranchise?.name ?? null,
          createdAt: t.createdAt,
        };
      });

    const runningTournaments = allTournamentRows.filter((t) => t.status !== 'completed');
    const completedTournamentsCount = allTournamentRows.filter((t) => t.status === 'completed').length;

    const onlineCount = Math.max(
      getGlobalOnlineUserCount(),
      enrichedUsers.filter((u) => u.online).length,
    );

    res.json({
      users: enrichedUsers,
      reports: reportList,
      activeMatches,
      runningTournaments,
      allTournaments: allTournamentRows,
      counts: {
        totalUsers: userCountRows[0]?.count ?? enrichedUsers.length,
        tournaments: allTournaments.length,
        completedTournaments: completedTournamentsCount,
        players: pCount[0]?.count ?? 0,
        matches: allMatches.length,
        activeMatches: activeMatches.length,
        onlineUsers: onlineCount,
      },
    });
  } catch (err) {
    console.error('Admin overview failed:', err);
    res.status(500).json({ error: 'Failed to load admin overview.' });
  }
});

app.delete('/api/admin/tournaments/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const tid = parseId(req.params.id);
    if (!tid) {
      res.status(400).json({ error: 'Invalid tournament ID.' });
      return;
    }
    const [existing] = await db.select().from(tournaments).where(eq(tournaments.id, tid)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Tournament not found.' });
      return;
    }
    broadcastRoom(`tournament:${tid}`, 'tournament_deleted', {
      tournamentId: tid,
      reason: 'Deleted by platform administrator.',
    });
    await db.delete(tournaments).where(eq(tournaments.id, tid));
    res.json({ terminated: true, deleted: true, tournamentId: tid });
  } catch (err) {
    console.error('Admin delete tournament failed:', err);
    res.status(500).json({ error: 'Failed to delete tournament.' });
  }
});

app.post('/api/admin/tournaments/bulk-delete', requireAuth, requireAdmin, async (req, res) => {
  try {
    const scope = req.body?.scope === 'all' ? 'all' : req.body?.scope === 'completed' ? 'completed' : null;
    if (!scope) {
      res.status(400).json({ error: 'Invalid delete scope. Use "completed" or "all".' });
      return;
    }
    const targets =
      scope === 'completed'
        ? await db.select({ id: tournaments.id }).from(tournaments).where(eq(tournaments.status, 'completed'))
        : await db.select({ id: tournaments.id }).from(tournaments);
    for (const row of targets) {
      broadcastRoom(`tournament:${row.id}`, 'tournament_deleted', {
        tournamentId: row.id,
        reason: 'Deleted by platform administrator.',
      });
    }
    if (targets.length > 0) {
      if (scope === 'completed') {
        await db.delete(tournaments).where(eq(tournaments.status, 'completed'));
      } else {
        await db.delete(tournaments);
      }
    }
    res.json({ deletedCount: targets.length, scope });
  } catch (err) {
    console.error('Admin bulk delete tournaments failed:', err);
    res.status(500).json({ error: 'Failed to delete tournaments.' });
  }
});

app.patch('/api/admin/reports/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const rid = parseId(req.params.id);
    const status = req.body?.status;
    if (!rid || !['open', 'reviewed', 'resolved'].includes(status)) {
      res.status(400).json({ error: 'Invalid report status.' });
      return;
    }
    const [updated] = await db.update(reports).set({ status }).where(eq(reports.id, rid)).returning();
    res.json({ report: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update report.' });
  }
});

app.get('/api/admin/export-zip', requireAuth, requireAdmin, (_req, res) => {
  const zipPath = path.resolve(process.cwd(), 'POWERPLAY-git-ready.zip');
  if (!fs.existsSync(zipPath)) {
    res.status(404).json({ error: 'Source archive not found.' });
    return;
  }
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="POWERPLAY-git-ready.zip"');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(zipPath).pipe(res);
});

app.get('/api/admin/export-report', requireAuth, requireAdmin, (_req, res) => {
  const reportPath = path.resolve(process.cwd(), 'ORIGINALITY_REPORT.md');
  if (!fs.existsSync(reportPath)) {
    res.status(404).json({ error: 'Originality report not found.' });
    return;
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ORIGINALITY_REPORT.md"');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(reportPath).pipe(res);
});

// ========================
// SERVER STARTUP (VITE IN DEV, STATIC IN PROD)
// ========================
const PORT = Number(process.env.PORT ?? 3000);
const server = http.createServer(app);
initWebSocketServer(server);

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  await ensureExtraSchema();

  // Immediately end AI proxy control, auto-resume paused auctions, and notify returning owners
  registerUserJoinHook((userId, room) => {
    handleUserRejoinedAuction(userId, room).catch(() => {});
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`POWERPLAY server running on http://0.0.0.0:${PORT}`);
    // Automatically settle expired auction lots & run 20s in-web reminder sweeps (Retention & Auction ONLY — never matches)
    setInterval(() => {
      sweepExpiredAuctionLots().catch(() => {});
      sweepRetentionTakeovers(async (tid) => {
        await initializeMegaAuction(tid);
      }).catch(() => {});
    }, 1500);
  });
}

startServer().catch((err) => {
  console.error('Failed to start POWERPLAY server:', err);
  process.exit(1);
});

// Suppress unused import warning on auctionStates if lint checks strictly
void auctionStates;
