import crypto from 'crypto';
import { db } from '../db/index.ts';
import {
  auctionBids,
  auctionStates,
  franchises,
  players,
  tournaments,
  tournamentSquadPlayers,
  tournamentTeams,
} from '../db/schema.ts';
import { and, eq, lte, notInArray, sql } from 'drizzle-orm';
import { aiShouldBid, computeAiMaxBid, type AuctionMarketContext } from './ai-manager.ts';
import { isSpinBowler } from './cricket-engine.ts';
import { isSpinStyle, nextBidIncrementLakhs } from '../lib/format.ts';
import { getAuctionBlock, getAuctionBlockRank } from '../lib/auction-blocks.ts';
import {
  broadcastRoom,
  broadcastUser,
  isUserGloballyOnline,
  isUserPresentInTournament,
} from './ws-hub.ts';
import {
  clearTournamentPhaseReminders,
  getReminderForTeam,
  isOwnerRecentlyHttpActive,
  listRemindersForTournament,
  markOwnerResponded,
  syncPhaseTakeoverState,
} from './takeover-reminder-service.ts';
import { generateLeagueFixtures } from './schedule-service.ts';

const resolvingAuctions = new Set<number>();
const fastForwardingAuctions = new Set<number>();
const lastProxyCheckAt = new Map<number, number>(); // tournamentId -> ms
const lastProxySignature = new Map<number, string>(); // tournamentId -> sorted csv state

const rejoinNotifyCooldown = new Map<string, number>(); // `${tid}:${userId}` -> ms

function markAuctionOwnerActive(tournamentId: number, teamId: number): boolean {
  return markOwnerResponded('auction', tournamentId, teamId);
}

export function getAuctionOnlineStatus(
  tournamentId: number,
  teamRows: Array<{ id: number; isAi: boolean; aiTakeoverActive: boolean; ownerUserId: number | null }>,
): {
  totalHumanOwners: number;
  onlineHumanCount: number;
  requiredOnlineCount: number;
  canRunAuction: boolean;
} {
  const humanOwnerIds = new Set<number>();
  const onlineOwnerIds = new Set<number>();
  for (const t of teamRows) {
    if (t.isAi || t.aiTakeoverActive || t.ownerUserId === null) continue;
    humanOwnerIds.add(t.ownerUserId);
    const online =
      isUserGloballyOnline(t.ownerUserId) ||
      isUserPresentInTournament(tournamentId, t.ownerUserId, 20_000) ||
      isOwnerRecentlyHttpActive('auction', tournamentId, t.id);
    if (online) onlineOwnerIds.add(t.ownerUserId);
  }
  const totalHumanOwners = humanOwnerIds.size;
  const requiredOnlineCount = Math.min(2, totalHumanOwners);
  return {
    totalHumanOwners,
    onlineHumanCount: onlineOwnerIds.size,
    requiredOnlineCount,
    canRunAuction: onlineOwnerIds.size >= requiredOnlineCount,
  };
}

/**
 * Returns ONLY human-owned teams whose owner was sent a WhatsApp reminder
 * and failed to respond within 20 seconds (status === 'ai_active').
 * Strictly applies to AUCTION ONLY (never matches).
 */
function getUnavailableHumanAuctionTeamIds(
  tournamentId: number,
  teamRows: Array<{ id: number; isAi: boolean; aiTakeoverActive: boolean; ownerUserId: number | null }>,
): Set<number> {
  const away = new Set<number>();
  for (const t of teamRows) {
    if (t.isAi || t.aiTakeoverActive) continue;
    if (t.ownerUserId === null) {
      away.add(t.id);
      continue;
    }
    if (isOwnerRecentlyHttpActive('auction', tournamentId, t.id)) continue;
    const rec = getReminderForTeam('auction', tournamentId, t.id);
    if (rec && rec.status === 'ai_active') {
      away.add(t.id);
    }
  }
  return away;
}

function isEffectiveAuctionAi(
  t: { id: number; isAi: boolean; aiTakeoverActive: boolean },
  unavailableTeamIds: Set<number>,
): boolean {
  return t.isAi || t.aiTakeoverActive || unavailableTeamIds.has(t.id);
}

async function waitForResolutionSlot(tournamentId: number, maxWaitMs = 1500): Promise<boolean> {
  const start = Date.now();
  while (resolvingAuctions.has(tournamentId) && Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 40));
  }
  return !resolvingAuctions.has(tournamentId);
}

function shuffleIds(ids: number[]): number[] {
  const arr = [...ids];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export async function initializeMegaAuction(tournamentId: number) {
  const existing = await db
    .select()
    .from(auctionStates)
    .where(eq(auctionStates.tournamentId, tournamentId))
    .limit(1);
  if (existing.length > 0) return existing[0];

  const [tournamentRow] = await db
    .select()
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId))
    .limit(1);

  const participatingTeams = await db
    .select({ code: franchises.code })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .where(eq(tournamentTeams.tournamentId, tournamentId));
  const participatingCodes = new Set(participatingTeams.map((t) => t.code));

  const takenRows = await db
    .select({ playerId: tournamentSquadPlayers.playerId })
    .from(tournamentSquadPlayers)
    .where(eq(tournamentSquadPlayers.tournamentId, tournamentId));
  const takenIds = takenRows.map((r) => r.playerId);

  const rawPool =
    takenIds.length > 0
      ? await db.select().from(players).where(notInArray(players.id, takenIds))
      : await db.select().from(players);

  // In Human-Only mode (no AI-managed franchises), auction ONLY released players of participating teams!
  const pool =
    tournamentRow && tournamentRow.aiFillEmptyTeams === false
      ? rawPool.filter((p) => Boolean(p.defaultFranchiseCode && participatingCodes.has(p.defaultFranchiseCode)))
      : rawPool;

  // Group into IPL-style auction blocks (Marquee, Indian/Overseas Capped/Uncapped × Role)
  // and shuffle inside each block so players come out block-by-block!
  const grouped = new Map<string, (typeof pool)[number][]>();
  for (const p of pool) {
    const blk = getAuctionBlock(p);
    if (!grouped.has(blk)) grouped.set(blk, []);
    grouped.get(blk)!.push(p);
  }
  const orderedBlocks = Array.from(grouped.entries()).sort(
    ([a], [b]) => getAuctionBlockRank(a) - getAuctionBlockRank(b),
  );
  const nominationOrder: number[] = [];
  for (const [, blockPlayers] of orderedBlocks) {
    nominationOrder.push(...shuffleIds(blockPlayers.map((p) => p.id)));
  }
  const firstPlayerId = nominationOrder[0] ?? null;
  const firstPlayer = pool.find((p) => p.id === firstPlayerId);

  const [created] = await db
    .insert(auctionStates)
    .values({
      tournamentId,
      // Wait for explicit creator permission before opening the Mega Auction & ticking lots!
      status: firstPlayerId ? 'awaiting_creator' : 'completed',
      round: 1,
      nominationOrder,
      currentIndex: 0,
      currentPlayerId: firstPlayerId,
      currentBidLakhs: firstPlayer?.basePriceLakhs ?? 0,
      currentBidderTeamId: null,
      passedTeamIds: [],
      timerEndsAt: null,
      soldCount: 0,
      unsoldPlayerIds: [],
      version: 1,
    })
    .returning();

  const [tRow] = await db
    .update(tournaments)
    .set({ status: 'auction', updatedAt: new Date() })
    .where(eq(tournaments.id, tournamentId))
    .returning();

  broadcastRoom(`tournament:${tournamentId}`, 'auction_update', {
    tournamentId,
    event: 'awaiting_creator',
  });

  // Notify creator to grant permission to start the Mega Auction, and inform other owners.
  const humanOwners = await db
    .select({ ownerUserId: tournamentTeams.ownerUserId })
    .from(tournamentTeams)
    .where(eq(tournamentTeams.tournamentId, tournamentId));
  const notified = new Set<number>();
  if (tRow?.creatorId) {
    notified.add(tRow.creatorId);
    broadcastUser(tRow.creatorId, 'auction_notification', {
      tournamentId,
      tournamentName: tRow.name,
      title: `Permission Needed · Start Mega Auction`,
      body: `All retentions are locked in ${tRow.name}. Open the Auction Hall and approve to start the Mega Auction.`,
      path: `/tournaments/${tournamentId}?tab=auction`,
    });
  }
  for (const row of humanOwners) {
    if (row.ownerUserId && !notified.has(row.ownerUserId)) {
      notified.add(row.ownerUserId);
      broadcastUser(row.ownerUserId, 'auction_notification', {
        tournamentId,
        tournamentName: tRow?.name ?? 'League',
        title: `Mega Auction Ready · ${tRow?.name ?? 'POWERPLAY'}`,
        body: `All retentions are locked! Waiting for the creator to approve and start the Mega Auction.`,
        path: `/tournaments/${tournamentId}?tab=auction`,
      });
    }
  }
  return created;
}

/**
 * Creator approves starting (or resuming) the Mega Auction.
 * Enforces that at least 2 human owners are online (or 1 if solo tournament vs AI).
 */
export async function approveAndStartMegaAuction(tournamentId: number) {
  const [state] = await db
    .select()
    .from(auctionStates)
    .where(eq(auctionStates.tournamentId, tournamentId))
    .limit(1);
  if (!state) throw new Error('Auction has not been initialized yet.');
  if (state.status === 'completed') throw new Error('Auction is already completed.');
  if (state.status === 'active') return state;

  const teamRows = await db
    .select({
      id: tournamentTeams.id,
      isAi: tournamentTeams.isAi,
      aiTakeoverActive: tournamentTeams.aiTakeoverActive,
      ownerUserId: tournamentTeams.ownerUserId,
    })
    .from(tournamentTeams)
    .where(eq(tournamentTeams.tournamentId, tournamentId));

  const onlineStatus = getAuctionOnlineStatus(tournamentId, teamRows);
  if (!onlineStatus.canRunAuction) {
    throw new Error(
      `At least ${onlineStatus.requiredOnlineCount} human owners must be online to start the Mega Auction (${onlineStatus.onlineHumanCount}/${onlineStatus.requiredOnlineCount} online).`,
    );
  }

  const [updated] = await db
    .update(auctionStates)
    .set({
      status: state.currentPlayerId ? 'active' : 'completed',
      timerEndsAt: state.currentPlayerId ? new Date(Date.now() + 30 * 1000) : null,
      version: state.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(auctionStates.id, state.id))
    .returning();

  if (updated.status === 'active') {
    await runAiBidsForCurrentLot(tournamentId);
  }

  const [tRow] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  const [firstPlayer] = updated.currentPlayerId
    ? await db.select().from(players).where(eq(players.id, updated.currentPlayerId)).limit(1)
    : [null];

  broadcastRoom(`tournament:${tournamentId}`, 'auction_update', {
    tournamentId,
    event: 'auction_started',
  });

  const notified = new Set<number>();
  for (const row of teamRows) {
    if (row.ownerUserId && !notified.has(row.ownerUserId)) {
      notified.add(row.ownerUserId);
      broadcastUser(row.ownerUserId, 'auction_notification', {
        tournamentId,
        tournamentName: tRow?.name ?? 'League',
        title: `Mega Auction Started! · ${tRow?.name ?? 'POWERPLAY'}`,
        body: firstPlayer
          ? `Creator started the Mega Auction! ${firstPlayer.name} is on the block.`
          : 'Mega Auction is now live — join the hall now!',
        path: `/tournaments/${tournamentId}?tab=auction`,
      });
    }
  }
  return updated;
}

/**
 * Triggered whenever a user reconnects to the website or joins a tournament/voice room.
 * - Immediately ends any temporary AI proxy takeover for their team (manual control resumes!).
 * - Auto-resumes an auction paused in 'waiting_owners' once >=2 human owners are back online.
 * - Sends an in-web notification informing them the Mega Auction has started & manual control is back.
 */
export async function handleUserRejoinedAuction(userId: number, room: string): Promise<void> {
  const isUserRoom = room === `user:${userId}`;
  const tourMatch = room.match(/^(?:tournament|voice:tournament|voice:auction):(\d+)$/);
  const targetTid = tourMatch ? Number(tourMatch[1]) : null;
  if (!isUserRoom && !targetTid) return;

  const ownedRows = await db
    .select({
      teamId: tournamentTeams.id,
      tournamentId: tournamentTeams.tournamentId,
      isAi: tournamentTeams.isAi,
      aiTakeoverActive: tournamentTeams.aiTakeoverActive,
      franchiseCode: franchises.code,
      tournamentName: tournaments.name,
      tournamentStatus: tournaments.status,
    })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .innerJoin(tournaments, eq(tournamentTeams.tournamentId, tournaments.id))
    .where(
      targetTid
        ? and(eq(tournamentTeams.ownerUserId, userId), eq(tournamentTeams.tournamentId, targetTid))
        : eq(tournamentTeams.ownerUserId, userId),
    );

  for (const row of ownedRows) {
    if (row.isAi || row.aiTakeoverActive) continue;

    if (row.tournamentStatus === 'retention') {
      const hadRetReminder = markOwnerResponded('retention', row.tournamentId, row.teamId);
      if (hadRetReminder) {
        broadcastRoom(`tournament:${row.tournamentId}`, 'tournament_update', {
          tournamentId: row.tournamentId,
          event: 'owner_responded',
        });
      }
      continue;
    }

    if (row.tournamentStatus !== 'auction') continue;

    const hadAiOrWarning = markAuctionOwnerActive(row.tournamentId, row.teamId);
    const [state] = await db
      .select()
      .from(auctionStates)
      .where(eq(auctionStates.tournamentId, row.tournamentId))
      .limit(1);
    if (!state || state.status === 'completed') continue;

    let effectiveStatus = state.status;
    let resumed = false;

    if (state.status === 'waiting_owners') {
      const allTeams = await db
        .select({
          id: tournamentTeams.id,
          isAi: tournamentTeams.isAi,
          aiTakeoverActive: tournamentTeams.aiTakeoverActive,
          ownerUserId: tournamentTeams.ownerUserId,
        })
        .from(tournamentTeams)
        .where(eq(tournamentTeams.tournamentId, row.tournamentId));
      const onlineStatus = getAuctionOnlineStatus(row.tournamentId, allTeams);
      if (onlineStatus.canRunAuction && state.currentPlayerId) {
        await db
          .update(auctionStates)
          .set({
            status: 'active',
            timerEndsAt: new Date(Date.now() + 25 * 1000),
            version: state.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(auctionStates.id, state.id));
        effectiveStatus = 'active';
        resumed = true;
      }
    }

    if (hadAiOrWarning || resumed) {
      broadcastRoom(`tournament:${row.tournamentId}`, 'auction_update', {
        tournamentId: row.tournamentId,
        event: resumed ? 'auction_resumed' : 'proxy_sync',
      });
    }

    // Rate-limit rejoin alert (instant when AI was active, otherwise once per 45s per tournament)
    const coolKey = `${row.tournamentId}:${userId}`;
    const lastSent = rejoinNotifyCooldown.get(coolKey) ?? 0;
    const now = Date.now();
    if (hadAiOrWarning || now - lastSent > 45_000) {
      rejoinNotifyCooldown.set(coolKey, now);
      if (effectiveStatus === 'active') {
        broadcastUser(userId, 'auction_notification', {
          tournamentId: row.tournamentId,
          tournamentName: row.tournamentName,
          title: `Mega Auction Live · ${row.franchiseCode}`,
          body: hadAiOrWarning
            ? `Welcome back! AI control ended — manual control of ${row.franchiseCode} is restored in ${row.tournamentName}.`
            : `Mega Auction has started in ${row.tournamentName}! Join now to bid for ${row.franchiseCode}.`,
          path: `/tournaments/${row.tournamentId}?tab=auction`,
        });
      } else if (effectiveStatus === 'waiting_owners') {
        broadcastUser(userId, 'auction_notification', {
          tournamentId: row.tournamentId,
          tournamentName: row.tournamentName,
          title: `Auction Paused · ${row.franchiseCode}`,
          body: `You're back in manual control of ${row.franchiseCode}. Auction resumes once at least 2 owners are online.`,
          path: `/tournaments/${row.tournamentId}?tab=auction`,
        });
      } else if (effectiveStatus === 'awaiting_creator') {
        broadcastUser(userId, 'auction_notification', {
          tournamentId: row.tournamentId,
          tournamentName: row.tournamentName,
          title: `Auction Awaiting Creator · ${row.tournamentName}`,
          body: `All retentions are locked. Waiting for the creator to approve and start the Mega Auction.`,
          path: `/tournaments/${row.tournamentId}?tab=auction`,
        });
      }
    }
  }
}

export async function getAuctionSnapshot(tournamentId: number) {
  const [state] = await db
    .select()
    .from(auctionStates)
    .where(eq(auctionStates.tournamentId, tournamentId))
    .limit(1);
  if (!state) return null;

  const [currentPlayer] = state.currentPlayerId
    ? await db.select().from(players).where(eq(players.id, state.currentPlayerId)).limit(1)
    : [null];

  const [tournamentRow] = await db
    .select()
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId))
    .limit(1);

  const participatingTeams = await db
    .select({
      teamId: tournamentTeams.id,
      id: tournamentTeams.id,
      code: franchises.code,
      isAi: tournamentTeams.isAi,
      aiTakeoverActive: tournamentTeams.aiTakeoverActive,
      ownerUserId: tournamentTeams.ownerUserId,
    })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .where(eq(tournamentTeams.tournamentId, tournamentId));
  const participatingFranchiseCodes = participatingTeams.map((t) => t.code);
  const autoAiProxyTeamIds = Array.from(
    getUnavailableHumanAuctionTeamIds(tournamentId, participatingTeams),
  );
  const onlineStatus = getAuctionOnlineStatus(tournamentId, participatingTeams);
  const takeoverReminders = listRemindersForTournament('auction', tournamentId);
  const awaitingCreator = state.status === 'awaiting_creator';
  const waitingForOnlineOwners =
    state.status === 'waiting_owners' || (state.status === 'active' && !onlineStatus.canRunAuction);
  const pausedReason = awaitingCreator
    ? 'Waiting for the tournament creator to approve and start the Mega Auction.'
    : waitingForOnlineOwners
      ? `Auction paused — at least ${onlineStatus.requiredOnlineCount} human owners must be online (${onlineStatus.onlineHumanCount}/${onlineStatus.requiredOnlineCount} online).`
      : null;
  const poolScope: 'human_only_released' | 'full_pool' =
    tournamentRow && tournamentRow.aiFillEmptyTeams === false ? 'human_only_released' : 'full_pool';

  const recentBids = await db
    .select({
      id: auctionBids.id,
      playerId: auctionBids.playerId,
      teamId: auctionBids.teamId,
      bidLakhs: auctionBids.bidLakhs,
      eventType: auctionBids.eventType,
      round: auctionBids.round,
      createdAt: auctionBids.createdAt,
      playerName: players.name,
    })
    .from(auctionBids)
    .innerJoin(players, eq(auctionBids.playerId, players.id))
    .where(eq(auctionBids.tournamentId, tournamentId))
    .orderBy(sql`${auctionBids.id} DESC`)
    .limit(30);

  // Load all bids for this tournament so we can compute exact active contenders & sold-lot contenders
  const allLotBids = await db
    .select({
      id: auctionBids.id,
      playerId: auctionBids.playerId,
      teamId: auctionBids.teamId,
      bidLakhs: auctionBids.bidLakhs,
      eventType: auctionBids.eventType,
      round: auctionBids.round,
      createdAt: auctionBids.createdAt,
    })
    .from(auctionBids)
    .where(eq(auctionBids.tournamentId, tournamentId))
    .orderBy(sql`${auctionBids.id} DESC`);

  // Current lot contenders (every team that placed a bid or passed on the current player in this round)
  const currentLotBids = state.currentPlayerId
    ? allLotBids.filter((b) => b.playerId === state.currentPlayerId && b.round === state.round)
    : [];

  const contenderMap = new Map<
    number,
    { teamId: number; highestBidLakhs: number; bidCount: number; lastEvent: string; isLeading: boolean; hasPassed: boolean }
  >();
  for (const b of currentLotBids) {
    const existing = contenderMap.get(b.teamId);
    if (!existing) {
      contenderMap.set(b.teamId, {
        teamId: b.teamId,
        highestBidLakhs: b.eventType === 'bid' ? b.bidLakhs : 0,
        bidCount: b.eventType === 'bid' ? 1 : 0,
        lastEvent: b.eventType,
        isLeading: state.currentBidderTeamId === b.teamId,
        hasPassed: state.passedTeamIds.includes(b.teamId),
      });
    } else {
      if (b.eventType === 'bid') {
        existing.highestBidLakhs = Math.max(existing.highestBidLakhs, b.bidLakhs);
        existing.bidCount += 1;
      }
      if (state.passedTeamIds.includes(b.teamId)) existing.hasPassed = true;
    }
  }
  const currentLotContenders = Array.from(contenderMap.values())
    .filter((c) => c.bidCount > 0 || c.hasPassed)
    .sort((a, b) => {
      if (a.isLeading !== b.isLeading) return a.isLeading ? -1 : 1;
      if (b.highestBidLakhs !== a.highestBidLakhs) return b.highestBidLakhs - a.highestBidLakhs;
      return (a.hasPassed ? 1 : 0) - (b.hasPassed ? 1 : 0);
    });

  // Compute detailed squad capacity counts per team (BAT / PACE / SPIN / AR / WK)
  const squadRowsAll = await db
    .select({
      teamId: tournamentSquadPlayers.teamId,
      role: players.role,
      bowlingStyle: players.bowlingStyle,
      isOverseas: players.isOverseas,
    })
    .from(tournamentSquadPlayers)
    .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
    .where(eq(tournamentSquadPlayers.tournamentId, tournamentId));

  const squadCountMap = new Map<
    number,
    {
      teamId: number;
      count: number;
      overseasCount: number;
      keepersCount: number;
      battersCount: number;
      pacersCount: number;
      spinnersCount: number;
      allRoundersCount: number;
    }
  >();
  for (const r of squadRowsAll) {
    let sc = squadCountMap.get(r.teamId);
    if (!sc) {
      sc = {
        teamId: r.teamId,
        count: 0,
        overseasCount: 0,
        keepersCount: 0,
        battersCount: 0,
        pacersCount: 0,
        spinnersCount: 0,
        allRoundersCount: 0,
      };
      squadCountMap.set(r.teamId, sc);
    }
    sc.count += 1;
    if (r.isOverseas) sc.overseasCount += 1;
    if (r.role === 'wicketkeeper') sc.keepersCount += 1;
    else if (r.role === 'batter') sc.battersCount += 1;
    else if (r.role === 'all_rounder') sc.allRoundersCount += 1;
    else if (r.role === 'bowler') {
      if (isSpinStyle(r.bowlingStyle)) sc.spinnersCount += 1;
      else sc.pacersCount += 1;
    }
  }
  const squadCounts = Array.from(squadCountMap.values());

  const upcomingIds = state.nominationOrder.slice(state.currentIndex + 1);
  const unsoldIds = state.unsoldPlayerIds ?? [];

  const allPlayers = await db.select().from(players);
  const playerMap = new Map(allPlayers.map((p) => [p.id, p]));

  const upcomingPlayers = upcomingIds
    .map((id) => playerMap.get(id))
    .filter((p): p is typeof players.$inferSelect => Boolean(p));

  const unsoldPlayers = unsoldIds
    .map((id) => playerMap.get(id))
    .filter((p): p is typeof players.$inferSelect => Boolean(p));

  // Build map of distinct bidder teamIds per player+round for sold lots table
  const biddersByPlayerRound = new Map<string, Set<number>>();
  for (const b of allLotBids) {
    if (b.eventType === 'bid' || b.eventType === 'sold') {
      const k = `${b.playerId}:${b.round}`;
      let s = biddersByPlayerRound.get(k);
      if (!s) {
        s = new Set<number>();
        biddersByPlayerRound.set(k, s);
      }
      s.add(b.teamId);
    }
  }

  const soldRowsRaw = await db
    .select({
      id: auctionBids.id,
      playerId: auctionBids.playerId,
      teamId: auctionBids.teamId,
      bidLakhs: auctionBids.bidLakhs,
      round: auctionBids.round,
      createdAt: auctionBids.createdAt,
      player: players,
    })
    .from(auctionBids)
    .innerJoin(players, eq(auctionBids.playerId, players.id))
    .where(and(eq(auctionBids.tournamentId, tournamentId), eq(auctionBids.eventType, 'sold')))
    .orderBy(sql`${auctionBids.id} DESC`);

  const soldRows = soldRowsRaw.map((row) => {
    const contenders = Array.from(biddersByPlayerRound.get(`${row.playerId}:${row.round}`) ?? new Set([row.teamId]));
    return {
      ...row,
      contenderTeamIds: contenders,
      contenderCount: contenders.length,
    };
  });

  const currentBlock = currentPlayer ? getAuctionBlock(currentPlayer) : null;
  const blockCounts = new Map<string, number>();
  for (const p of upcomingPlayers) {
    const blk = getAuctionBlock(p);
    blockCounts.set(blk, (blockCounts.get(blk) ?? 0) + 1);
  }
  const blockSummary = Array.from(blockCounts.entries())
    .sort(([a], [b]) => getAuctionBlockRank(a) - getAuctionBlockRank(b))
    .map(([name, count]) => ({ name, count }));

  return {
    state,
    currentPlayer,
    currentBlock,
    blockSummary,
    poolScope,
    participatingFranchiseCodes,
    autoAiProxyTeamIds,
    takeoverReminders,
    onlineHumanCount: onlineStatus.onlineHumanCount,
    requiredOnlineCount: onlineStatus.requiredOnlineCount,
    waitingForOnlineOwners,
    awaitingCreator,
    pausedReason,
    recentBids,
    currentLotContenders,
    currentLotBids: currentLotBids.filter((b) => b.eventType === 'bid').slice(0, 12),
    squadCounts,
    nextBidLakhs: currentPlayer
      ? state.currentBidderTeamId === null
        ? currentPlayer.basePriceLakhs
        : state.currentBidLakhs + nextBidIncrementLakhs(state.currentBidLakhs)
      : 0,
    totalInPool: state.nominationOrder.length,
    upcomingPlayers,
    unsoldPlayers,
    soldLots: soldRows,
  };
}

async function getTeamAiSnapshot(tournamentId: number, tournament: typeof tournaments.$inferSelect) {
  const teams = await db
    .select({
      team: tournamentTeams,
      franchiseCode: franchises.code,
    })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .where(eq(tournamentTeams.tournamentId, tournamentId));

  const squadRows = await db
    .select({
      teamId: tournamentSquadPlayers.teamId,
      player: players,
    })
    .from(tournamentSquadPlayers)
    .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
    .where(eq(tournamentSquadPlayers.tournamentId, tournamentId));

  const map = new Map<number, (typeof players.$inferSelect)[]>();
  for (const r of squadRows) {
    if (!map.has(r.teamId)) map.set(r.teamId, []);
    map.get(r.teamId)!.push(r.player);
  }

  return teams.map(({ team: t, franchiseCode }) => ({
    row: t,
    snapshot: {
      teamId: t.id,
      franchiseCode,
      purseRemainingLakhs: t.purseRemainingLakhs,
      totalPurseLakhs: tournament.totalPurseLakhs,
      squad: map.get(t.id) ?? [],
      minSquadSize: tournament.minSquadSize,
      maxSquadSize: tournament.maxSquadSize,
      maxOverseas: tournament.maxOverseas,
    },
  }));
}

export async function placeAuctionBid(
  tournamentId: number,
  teamId: number,
  amountLakhs?: number,
): Promise<{ success: boolean; bidLakhs: number }> {
  if (fastForwardingAuctions.has(tournamentId)) {
    throw new Error('Host is skipping lots — please wait a moment and bid on the new player.');
  }
  markAuctionOwnerActive(tournamentId, teamId);

  const res = await db.transaction(async (tx) => {
    const [tournament] = await tx
      .select()
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId))
      .limit(1);
    if (!tournament) throw new Error('Tournament not found.');

    const [state] = await tx
      .select()
      .from(auctionStates)
      .where(eq(auctionStates.tournamentId, tournamentId))
      .for('update');
    if (!state || !state.currentPlayerId) {
      throw new Error('No active auction lot right now.');
    }
    if (state.status === 'awaiting_creator') {
      throw new Error('Waiting for the tournament creator to approve and start the Mega Auction.');
    }
    if (state.status === 'waiting_owners') {
      throw new Error('Auction is paused until at least 2 human owners are online.');
    }
    if (state.status !== 'active') {
      throw new Error('No active auction lot right now.');
    }
    if (state.timerEndsAt && state.timerEndsAt.getTime() < Date.now() - 2500) {
      throw new Error('Lot timer expired — hammering player now.');
    }

    if (state.passedTeamIds.includes(teamId)) {
      throw new Error('Your franchise has already passed on this player.');
    }
    if (state.currentBidderTeamId === teamId) {
      throw new Error('Your franchise already holds the highest bid.');
    }

    const [team] = await tx
      .select()
      .from(tournamentTeams)
      .where(and(eq(tournamentTeams.id, teamId), eq(tournamentTeams.tournamentId, tournamentId)))
      .for('update');
    if (!team) throw new Error('Franchise not found in this tournament.');

    const [player] = await tx
      .select()
      .from(players)
      .where(eq(players.id, state.currentPlayerId))
      .limit(1);
    if (!player) throw new Error('Current player not found.');

    const squadRows = await tx
      .select({ player: players })
      .from(tournamentSquadPlayers)
      .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
      .where(
        and(
          eq(tournamentSquadPlayers.tournamentId, tournamentId),
          eq(tournamentSquadPlayers.teamId, teamId),
        ),
      );

    if (squadRows.length >= tournament.maxSquadSize) {
      throw new Error(`Maximum squad size (${tournament.maxSquadSize}) reached.`);
    }
    const overseasCount = squadRows.filter((s) => s.player.isOverseas).length;
    if (player.isOverseas && overseasCount >= tournament.maxOverseas) {
      throw new Error(`Maximum overseas limit (${tournament.maxOverseas}) reached.`);
    }

    const requiredBid =
      state.currentBidderTeamId === null
        ? player.basePriceLakhs
        : state.currentBidLakhs + nextBidIncrementLakhs(state.currentBidLakhs);
    const bidAmount = amountLakhs && amountLakhs >= requiredBid ? amountLakhs : requiredBid;

    if (bidAmount > team.purseRemainingLakhs) {
      throw new Error('Insufficient remaining purse for this bid.');
    }

    await tx
      .update(auctionStates)
      .set({
        currentBidLakhs: bidAmount,
        currentBidderTeamId: teamId,
        timerEndsAt: new Date(Date.now() + 25 * 1000),
        version: state.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(auctionStates.id, state.id));

    await tx.insert(auctionBids).values({
      tournamentId,
      playerId: player.id,
      teamId,
      bidLakhs: bidAmount,
      eventType: 'bid',
      round: state.round,
    });

    return { success: true, bidLakhs: bidAmount };
  });

  // After a human (or external) bid, let eligible AI franchises respond naturally
  await runAiBidsForCurrentLot(tournamentId, 2);
  broadcastRoom(`tournament:${tournamentId}`, 'auction_update', { tournamentId });
  return res;
}

async function buildAuctionMarketContext(
  state: typeof auctionStates.$inferSelect,
): Promise<AuctionMarketContext> {
  const remainingIds = [
    ...state.nominationOrder.slice(state.currentIndex + 1),
    ...state.unsoldPlayerIds,
  ];
  const market: AuctionMarketContext = {
    remainingCount: remainingIds.length,
    remainingByRole: { batter: 0, bowler: 0, all_rounder: 0, wicketkeeper: 0 },
    remainingPacers: 0,
    remainingSpinners: 0,
    remainingIndianCapped: 0,
    remainingStars: 0,
    round: state.round,
  };
  if (remainingIds.length > 0) {
    const remRows = await db
      .select({
        role: players.role,
        bowlingStyle: players.bowlingStyle,
        isOverseas: players.isOverseas,
        isCapped: players.isCapped,
        overallRating: players.overallRating,
      })
      .from(players)
      .where(sql`${players.id} IN (${sql.join(remainingIds.map((id) => sql`${id}`), sql`, `)})`);
    for (const rr of remRows) {
      if (rr.role in market.remainingByRole) {
        market.remainingByRole[rr.role as keyof AuctionMarketContext['remainingByRole']]++;
      }
      if (rr.role === 'bowler' || rr.role === 'all_rounder') {
        if (isSpinBowler(rr.bowlingStyle)) market.remainingSpinners++;
        else market.remainingPacers++;
      }
      if (!rr.isOverseas && rr.isCapped) market.remainingIndianCapped++;
      if (rr.overallRating >= 85) market.remainingStars++;
    }
  }
  return market;
}

function computeAuctionBiddingWarPrice(
  startBid: number,
  runnerUpMax: number,
  winnerMax: number,
): { winningBid: number; runnerUpBid: number } {
  let price = startBid;
  let runnerUpBid = startBid;
  let guard = 0;
  while (price <= runnerUpMax && guard < 120) {
    const next = price + nextBidIncrementLakhs(price);
    if (next > winnerMax) break;
    runnerUpBid = price;
    price = next;
    guard++;
  }
  const finalWin = Math.min(price, winnerMax);
  return {
    winningBid: finalWin,
    runnerUpBid: Math.min(runnerUpBid, runnerUpMax, finalWin),
  };
}

/**
 * Resolves the entire AI bidding war strategically using each AI franchise's
 * current squad composition, remaining purse, role needs, and live market scarcity.
 * Returns whether any AI team placed/held a winning bid (if none want the player,
 * the lot stays unbid and gets skipped as unsold).
 */
export async function resolveAiBiddingWar(
  tournamentId: number,
): Promise<{ bidderChanged: boolean; wonByAi: boolean; skippedNoInterest: boolean }> {
  const [tournament] = await db
    .select()
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId))
    .limit(1);
  if (!tournament) return { bidderChanged: false, wonByAi: false, skippedNoInterest: false };

  const [state] = await db
    .select()
    .from(auctionStates)
    .where(eq(auctionStates.tournamentId, tournamentId))
    .limit(1);
  if (!state || state.status !== 'active' || !state.currentPlayerId) {
    return { bidderChanged: false, wonByAi: false, skippedNoInterest: false };
  }

  const [player] = await db
    .select()
    .from(players)
    .where(eq(players.id, state.currentPlayerId))
    .limit(1);
  if (!player) return { bidderChanged: false, wonByAi: false, skippedNoInterest: false };

  const market = await buildAuctionMarketContext(state);
  const teamSnapshots = await getTeamAiSnapshot(tournamentId, tournament);
  const unavailableTeamIds = getUnavailableHumanAuctionTeamIds(
    tournamentId,
    teamSnapshots.map((t) => t.row),
  );
  const aiTeams = teamSnapshots.filter((t) => isEffectiveAuctionAi(t.row, unavailableTeamIds));
  if (aiTeams.length === 0) {
    return {
      bidderChanged: false,
      wonByAi: false,
      skippedNoInterest: state.currentBidderTeamId === null,
    };
  }

  const startPrice =
    state.currentBidderTeamId === null
      ? player.basePriceLakhs
      : state.currentBidLakhs + nextBidIncrementLakhs(state.currentBidLakhs);

  type Candidate = {
    item: (typeof teamSnapshots)[number];
    maxBid: number;
    isCurrentLeader: boolean;
    rankScore: number;
  };
  const contenders: Candidate[] = [];

  for (const item of aiTeams) {
    const isCurrentLeader = item.row.id === state.currentBidderTeamId;
    if (!isCurrentLeader && state.passedTeamIds.includes(item.row.id)) continue;

    const squad = item.snapshot.squad;
    const osCount = squad.filter((p) => p.isOverseas).length;
    const eligibleSlots =
      isCurrentLeader ||
      (squad.length < tournament.maxSquadSize &&
        (!player.isOverseas || osCount < tournament.maxOverseas) &&
        item.row.purseRemainingLakhs >= startPrice);
    if (!eligibleSlots) continue;

    let maxBid = computeAiMaxBid(item.snapshot, player, market);
    // In Round 2 (accelerated round), allow AI teams short of minSquadSize to pick up unbid players at base price
    if (
      state.round >= 2 &&
      state.currentBidderTeamId === null &&
      squad.length < tournament.minSquadSize &&
      maxBid < player.basePriceLakhs &&
      item.row.purseRemainingLakhs >= player.basePriceLakhs
    ) {
      maxBid = player.basePriceLakhs;
    }

    const tieBreak = ((item.row.id * 17 + state.version * 31) % 100) / 1000;
    if (isCurrentLeader) {
      // Leader already committed currentBidLakhs; compare its true valuation against challengers
      contenders.push({
        item,
        maxBid: Math.max(state.currentBidLakhs, maxBid),
        isCurrentLeader: true,
        rankScore: Math.max(state.currentBidLakhs, maxBid) + tieBreak,
      });
    } else if (maxBid >= startPrice) {
      contenders.push({
        item,
        maxBid: Math.min(maxBid, item.row.purseRemainingLakhs),
        isCurrentLeader: false,
        rankScore: Math.min(maxBid, item.row.purseRemainingLakhs) + tieBreak,
      });
    }
  }

  contenders.sort((a, b) => b.rankScore - a.rankScore);

  if (contenders.length === 0) {
    return {
      bidderChanged: false,
      wonByAi: false,
      skippedNoInterest: state.currentBidderTeamId === null,
    };
  }

  const winner = contenders[0];
  const runnerUp = contenders[1] ?? null;

  // If the current AI leader already holds the highest valuation and no challenger meets startPrice
  if (winner.isCurrentLeader && (!runnerUp || runnerUp.maxBid < startPrice)) {
    return { bidderChanged: false, wonByAi: true, skippedNoInterest: false };
  }

  let winningBid = startPrice;
  let runnerUpBid: number | null = null;
  let runnerUpTeamId: number | null = null;

  if (!runnerUp) {
    winningBid = startPrice;
  } else {
    const war = computeAuctionBiddingWarPrice(startPrice, runnerUp.maxBid, winner.maxBid);
    winningBid = Math.min(war.winningBid, winner.item.row.purseRemainingLakhs);
    if (!runnerUp.isCurrentLeader && war.runnerUpBid >= startPrice && war.runnerUpBid < winningBid) {
      runnerUpTeamId = runnerUp.item.row.id;
      runnerUpBid = Math.min(war.runnerUpBid, runnerUp.item.row.purseRemainingLakhs);
    }
  }

  const committed = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(auctionStates)
      .where(eq(auctionStates.id, state.id))
      .for('update');
    if (!locked || locked.version !== state.version || locked.status !== 'active') {
      return false;
    }

    if (runnerUpTeamId !== null && runnerUpBid !== null) {
      await tx.insert(auctionBids).values({
        tournamentId,
        playerId: player.id,
        teamId: runnerUpTeamId,
        bidLakhs: runnerUpBid,
        eventType: 'bid',
        round: locked.round,
      });
    }

    await tx
      .update(auctionStates)
      .set({
        currentBidLakhs: winningBid,
        currentBidderTeamId: winner.item.row.id,
        timerEndsAt: new Date(Date.now() + 25 * 1000),
        version: locked.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(auctionStates.id, locked.id));

    await tx.insert(auctionBids).values({
      tournamentId,
      playerId: player.id,
      teamId: winner.item.row.id,
      bidLakhs: winningBid,
      eventType: 'bid',
      round: locked.round,
    });

    return true;
  });

  return {
    bidderChanged: committed,
    wonByAi: true,
    skippedNoInterest: false,
  };
}

export async function runAiBidsForCurrentLot(
  tournamentId: number,
  maxRounds = 3,
  opts: { onlyTeamIds?: Set<number> } = {},
): Promise<number> {
  let bidsPlaced = 0;
  for (let round = 0; round < maxRounds; round++) {
    const [tournament] = await db
      .select()
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId))
      .limit(1);
    if (!tournament) break;

    const [state] = await db
      .select()
      .from(auctionStates)
      .where(eq(auctionStates.tournamentId, tournamentId))
      .limit(1);
    if (!state || state.status !== 'active' || !state.currentPlayerId) break;

    const [player] = await db
      .select()
      .from(players)
      .where(eq(players.id, state.currentPlayerId))
      .limit(1);
    if (!player) break;

    const market = await buildAuctionMarketContext(state);

    const teamSnapshots = await getTeamAiSnapshot(tournamentId, tournament);
    const unavailableTeamIds = getUnavailableHumanAuctionTeamIds(
      tournamentId,
      teamSnapshots.map((t) => t.row),
    );
    const aiTeams = teamSnapshots.filter(
      (t) =>
        isEffectiveAuctionAi(t.row, unavailableTeamIds) &&
        (!opts.onlyTeamIds || opts.onlyTeamIds.has(t.row.id)) &&
        !state.passedTeamIds.includes(t.row.id) &&
        t.row.id !== state.currentBidderTeamId,
    );

    // Pick the AI franchise with the HIGHEST strategic utility (creating realistic bidding wars instead of fixed array order!)
    let winner: { teamId: number; bid: number; utility: number } | null = null;
    for (const item of aiTeams) {
      const decision = aiShouldBid(
        item.snapshot,
        player,
        state.currentBidLakhs,
        state.currentBidderTeamId,
        player.basePriceLakhs,
        market,
      );
      if (decision !== null) {
        const tieBreak = ((item.row.id * 17 + state.version * 31) % 100) / 1000;
        const rankedUtility = decision.utility + tieBreak;
        if (!winner || rankedUtility > winner.utility) {
          winner = { teamId: item.row.id, bid: decision.bid, utility: rankedUtility };
        }
      }
    }

    if (!winner) break;

    // Commit AI bid transactionally
    const committed = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(auctionStates)
        .where(eq(auctionStates.id, state.id))
        .for('update');
      if (!locked || locked.version !== state.version || locked.currentBidderTeamId === winner!.teamId) {
        return false;
      }
      await tx
        .update(auctionStates)
        .set({
          currentBidLakhs: winner!.bid,
          currentBidderTeamId: winner!.teamId,
          timerEndsAt: new Date(Date.now() + 25 * 1000),
          version: locked.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(auctionStates.id, locked.id));

      await tx.insert(auctionBids).values({
        tournamentId,
        playerId: player.id,
        teamId: winner!.teamId,
        bidLakhs: winner!.bid,
        eventType: 'bid',
        round: locked.round,
      });
      return true;
    });

    if (!committed) break;
    bidsPlaced++;
  }
  return bidsPlaced;
}

export async function passAuctionLot(tournamentId: number, teamId: number): Promise<void> {
  markAuctionOwnerActive(tournamentId, teamId);
  let allActiveHumansPassed = false;
  let humanLeads = false;
  let hasAiTeams = false;

  await db.transaction(async (tx) => {
    const [tournament] = await tx
      .select()
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId))
      .limit(1);
    if (!tournament) throw new Error('Tournament not found.');

    const [state] = await tx
      .select()
      .from(auctionStates)
      .where(eq(auctionStates.tournamentId, tournamentId))
      .for('update');
    if (!state || state.status !== 'active' || !state.currentPlayerId) {
      throw new Error('No active auction lot.');
    }
    if (state.currentBidderTeamId === teamId) {
      throw new Error('The highest bidder cannot pass on their own bid.');
    }
    if (state.passedTeamIds.includes(teamId)) return;

    const [player] = await tx
      .select()
      .from(players)
      .where(eq(players.id, state.currentPlayerId))
      .limit(1);
    if (!player) throw new Error('Current player not found.');

    const updatedPassed = [...state.passedTeamIds, teamId];
    await tx
      .update(auctionStates)
      .set({
        passedTeamIds: updatedPassed,
        version: state.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(auctionStates.id, state.id));

    await tx.insert(auctionBids).values({
      tournamentId,
      playerId: state.currentPlayerId,
      teamId,
      bidLakhs: state.currentBidLakhs,
      eventType: 'pass',
      round: state.round,
    });

    const allTeams = await tx
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.tournamentId, tournamentId));
    const unavailableTeamIds = getUnavailableHumanAuctionTeamIds(tournamentId, allTeams);
    hasAiTeams = allTeams.some((t) => isEffectiveAuctionAi(t, unavailableTeamIds));

    const squadRows = await tx
      .select({ teamId: tournamentSquadPlayers.teamId, isOverseas: players.isOverseas })
      .from(tournamentSquadPlayers)
      .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
      .where(eq(tournamentSquadPlayers.tournamentId, tournamentId));

    const squadSizeMap = new Map<number, number>();
    const osCountMap = new Map<number, number>();
    for (const r of squadRows) {
      squadSizeMap.set(r.teamId, (squadSizeMap.get(r.teamId) ?? 0) + 1);
      if (r.isOverseas) osCountMap.set(r.teamId, (osCountMap.get(r.teamId) ?? 0) + 1);
    }

    const requiredBid =
      state.currentBidderTeamId === null
        ? player.basePriceLakhs
        : state.currentBidLakhs + nextBidIncrementLakhs(state.currentBidLakhs);

    const activeHumans = allTeams.filter((t) => !isEffectiveAuctionAi(t, unavailableTeamIds));
    const remainingEligibleHumans = activeHumans.filter((t) => {
      if (updatedPassed.includes(t.id) || t.id === state.currentBidderTeamId) return false;
      const sz = squadSizeMap.get(t.id) ?? 0;
      const os = osCountMap.get(t.id) ?? 0;
      if (sz >= tournament.maxSquadSize) return false;
      if (player.isOverseas && os >= tournament.maxOverseas) return false;
      if (t.purseRemainingLakhs < requiredBid) return false;
      return true;
    });

    if (remainingEligibleHumans.length === 0) {
      allActiveHumansPassed = true;
      const leaderTeam = state.currentBidderTeamId
        ? allTeams.find((t) => t.id === state.currentBidderTeamId)
        : null;
      humanLeads = Boolean(leaderTeam && !isEffectiveAuctionAi(leaderTeam, unavailableTeamIds));
    }
  });

  if (allActiveHumansPassed) {
    if (!hasAiTeams) {
      // Human-only tournament: skip immediately (unsold) if nobody bid, or sell to leading human
      await resolveCurrentAuctionLot(tournamentId, { skipAiCheck: true });
      return;
    }

    if (humanLeads) {
      // A human holds the highest bid and all other active humans passed:
      // Let AI place ONE counter-bid if it wants to beat them so the human can still respond;
      // otherwise hammer SOLD immediately to the leading human!
      const aiCounterBids = await runAiBidsForCurrentLot(tournamentId, 1);
      if (aiCounterBids > 0) {
        broadcastRoom(`tournament:${tournamentId}`, 'auction_update', { tournamentId });
      } else {
        await resolveCurrentAuctionLot(tournamentId, { skipAiCheck: true });
      }
      return;
    }

    // All active human owners passed and NO human leads:
    // Let AI strategically compute max prices & decide winner based on squad/purse, or skip if no AI wants him!
    await resolveAiBiddingWar(tournamentId);
    await resolveCurrentAuctionLot(tournamentId, { skipAiCheck: true });
    return;
  }

  await runAiBidsForCurrentLot(tournamentId, 2);
  broadcastRoom(`tournament:${tournamentId}`, 'auction_update', { tournamentId });
}

export interface ResolveLotOptions {
  onlyIfExpired?: boolean;
  skipAiCheck?: boolean;
  skipBroadcast?: boolean;
  skipNextLotAi?: boolean;
  expectedPlayerId?: number;
}

export async function resolveCurrentAuctionLot(tournamentId: number, opts: ResolveLotOptions = {}) {
  if (opts.onlyIfExpired && fastForwardingAuctions.has(tournamentId)) {
    return { skipped: true, lotResult: 'unsold' as const, nextPlayerId: null, completed: false };
  }
  if (resolvingAuctions.has(tournamentId)) {
    if (opts.onlyIfExpired) {
      return { skipped: true, lotResult: 'unsold' as const, nextPlayerId: null, completed: false };
    }
    const slotFree = await waitForResolutionSlot(tournamentId);
    if (!slotFree) {
      return { skipped: true, lotResult: 'unsold' as const, nextPlayerId: null, completed: false };
    }
  }
  resolvingAuctions.add(tournamentId);
  try {
    // Only let AI take one final bidding check on manual hammers, NOT when the timer already expired
    // (otherwise an AI bid resets timerEndsAt and stalls the lot indefinitely).
    if (!opts.skipAiCheck && !opts.onlyIfExpired) {
      await runAiBidsForCurrentLot(tournamentId, 4);
    }

    const outcome = await db.transaction(async (tx) => {
      const [tournament] = await tx
        .select()
        .from(tournaments)
        .where(eq(tournaments.id, tournamentId))
        .limit(1);
      if (!tournament) throw new Error('Tournament not found.');

      const [state] = await tx
        .select()
        .from(auctionStates)
        .where(eq(auctionStates.tournamentId, tournamentId))
        .for('update');
      if (!state || state.status !== 'active' || !state.currentPlayerId) {
        if (opts.onlyIfExpired) {
          return { skipped: true as const, lotResult: 'unsold' as const, nextPlayerId: null, completed: false };
        }
        throw new Error('Auction is not active.');
      }
      if (opts.expectedPlayerId && state.currentPlayerId !== opts.expectedPlayerId) {
        return { skipped: true as const, lotResult: 'unsold' as const, nextPlayerId: state.currentPlayerId, completed: false };
      }
      if (opts.onlyIfExpired && state.timerEndsAt && state.timerEndsAt.getTime() > Date.now()) {
        return { skipped: true as const, lotResult: 'unsold' as const, nextPlayerId: state.currentPlayerId, completed: false };
      }

      const playerId = state.currentPlayerId;
      const [soldPlayerRow] = await tx
        .select()
        .from(players)
        .where(eq(players.id, playerId))
        .limit(1);
      let soldCount = state.soldCount;
      let unsoldIds = [...state.unsoldPlayerIds];
      let lotResult: 'sold' | 'unsold' = 'unsold';
      let soldTeamCode: string | null = null;
      let soldBidLakhs = 0;

      if (state.currentBidderTeamId) {
        const [team] = await tx
          .select()
          .from(tournamentTeams)
          .where(eq(tournamentTeams.id, state.currentBidderTeamId))
          .for('update');
        if (team && team.purseRemainingLakhs >= state.currentBidLakhs) {
          const [fr] = await tx
            .select({ code: franchises.code })
            .from(franchises)
            .where(eq(franchises.id, team.franchiseId))
            .limit(1);
          await tx
            .insert(tournamentSquadPlayers)
            .values({
              tournamentId,
              teamId: team.id,
              playerId,
              acquisitionType: 'auction',
              priceLakhs: state.currentBidLakhs,
            })
            .onConflictDoNothing();

          await tx
            .update(tournamentTeams)
            .set({ purseRemainingLakhs: team.purseRemainingLakhs - state.currentBidLakhs })
            .where(eq(tournamentTeams.id, team.id));

          await tx.insert(auctionBids).values({
            tournamentId,
            playerId,
            teamId: team.id,
            bidLakhs: state.currentBidLakhs,
            eventType: 'sold',
            round: state.round,
          });

          soldCount++;
          lotResult = 'sold';
          soldTeamCode = fr?.code ?? 'TEAM';
          soldBidLakhs = state.currentBidLakhs;
        } else {
          unsoldIds.push(playerId);
        }
      } else {
        unsoldIds.push(playerId);
      }

      let nextIndex = state.currentIndex + 1;
      let nextOrder = state.nominationOrder;
      let nextRound = state.round;
      let nextPlayerId: number | null = nextOrder[nextIndex] ?? null;

      if (!nextPlayerId && unsoldIds.length > 0 && state.round < 2) {
        nextRound = state.round + 1;
        nextOrder = shuffleIds(unsoldIds);
        unsoldIds = [];
        nextIndex = 0;
        nextPlayerId = nextOrder[0] ?? null;
      }

      const nextPlayer = nextPlayerId
        ? (await tx.select().from(players).where(eq(players.id, nextPlayerId)).limit(1))[0]
        : null;

      await tx
        .update(auctionStates)
        .set({
          status: nextPlayerId ? 'active' : 'completed',
          round: nextRound,
          nominationOrder: nextOrder,
          currentIndex: nextIndex,
          currentPlayerId: nextPlayerId,
          currentBidLakhs: nextPlayer?.basePriceLakhs ?? 0,
          currentBidderTeamId: null,
          passedTeamIds: [],
          timerEndsAt: nextPlayerId ? new Date(Date.now() + 30 * 1000) : null,
          soldCount,
          unsoldPlayerIds: unsoldIds,
          version: state.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(auctionStates.id, state.id));

      return {
        skipped: false as const,
        lotResult,
        playerName: soldPlayerRow?.name ?? 'Player',
        soldTeamCode,
        soldBidLakhs,
        nextPlayerId,
        completed: !nextPlayerId,
      };
    });

    if (outcome.skipped) return outcome;

    if (outcome.completed) {
      await completeAuctionAndScheduleLeague(tournamentId);
    } else {
      if (!opts.skipNextLotAi) {
        await runAiBidsForCurrentLot(tournamentId, 2);
      }
      if (!opts.skipBroadcast) {
        broadcastRoom(`tournament:${tournamentId}`, 'auction_update', {
          tournamentId,
          event: 'hammer',
          ...outcome,
        });
      }
    }
    return outcome;
  } finally {
    resolvingAuctions.delete(tournamentId);
  }
}

export async function sweepExpiredAuctionLots(): Promise<number> {
  const now = Date.now();
  const liveAuctions = await db
    .select({
      id: auctionStates.id,
      tournamentId: auctionStates.tournamentId,
      status: auctionStates.status,
      timerEndsAt: auctionStates.timerEndsAt,
      updatedAt: auctionStates.updatedAt,
      currentPlayerId: auctionStates.currentPlayerId,
      version: auctionStates.version,
    })
    .from(auctionStates)
    .where(sql`${auctionStates.status} IN ('active', 'waiting_owners')`);

  let hammered = 0;
  for (const row of liveAuctions) {
    if (fastForwardingAuctions.has(row.tournamentId)) continue;

    // Enforce >=2 online human owners even when AI temporarily took over inactive teams
    const teamRows = await db
      .select({
        id: tournamentTeams.id,
        isAi: tournamentTeams.isAi,
        aiTakeoverActive: tournamentTeams.aiTakeoverActive,
        ownerUserId: tournamentTeams.ownerUserId,
        franchiseCode: franchises.code,
      })
      .from(tournamentTeams)
      .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
      .where(eq(tournamentTeams.tournamentId, row.tournamentId));

    const onlineStatus = getAuctionOnlineStatus(row.tournamentId, teamRows);

    if (!onlineStatus.canRunAuction) {
      if (row.status === 'active') {
        await db
          .update(auctionStates)
          .set({
            status: 'waiting_owners',
            timerEndsAt: null,
            version: row.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(auctionStates.id, row.id));
        broadcastRoom(`tournament:${row.tournamentId}`, 'auction_update', {
          tournamentId: row.tournamentId,
          event: 'waiting_owners',
        });
      }
      continue;
    }

    // Resume automatically once >=2 human owners are back online!
    if (row.status === 'waiting_owners') {
      await db
        .update(auctionStates)
        .set({
          status: row.currentPlayerId ? 'active' : 'completed',
          timerEndsAt: row.currentPlayerId ? new Date(Date.now() + 25 * 1000) : null,
          version: row.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(auctionStates.id, row.id));
      broadcastRoom(`tournament:${row.tournamentId}`, 'auction_update', {
        tournamentId: row.tournamentId,
        event: 'auction_resumed',
      });
      continue;
    }

    // Settle expired lots first
    if (row.timerEndsAt && row.timerEndsAt.getTime() <= now) {
      try {
        const res = await resolveCurrentAuctionLot(row.tournamentId, {
          onlyIfExpired: true,
          skipAiCheck: true,
        });
        if (!res.skipped) hammered++;
      } catch {
        // Keep sweeping other auctions even if one fails transiently
      }
      continue;
    }

    // Check auction-only 20s in-web reminder -> auto-AI takeover for unavailable human owners
    if (!row.currentPlayerId) continue;
    const prevCheck = lastProxyCheckAt.get(row.tournamentId) ?? 0;
    if (now - prevCheck < 2500) continue;
    lastProxyCheckAt.set(row.tournamentId, now);

    try {
      const [tRow] = await db
        .select({ name: tournaments.name })
        .from(tournaments)
        .where(eq(tournaments.id, row.tournamentId))
        .limit(1);

      const { aiTakeoverTeamIds: unavailableSet, changed, activeReminders } =
        await syncPhaseTakeoverState({
          phase: 'auction',
          tournamentId: row.tournamentId,
          tournamentName: tRow?.name ?? `Tournament #${row.tournamentId}`,
          teamRows: teamRows.map((tr) => ({
            ...tr,
            needsAction: true,
          })),
        });

      const sig = activeReminders
        .map((r) => `${r.teamId}:${r.status}`)
        .sort()
        .join(',');
      const prevSig = lastProxySignature.get(row.tournamentId);
      let shouldBroadcast = changed;
      if (prevSig !== undefined && prevSig !== sig) {
        shouldBroadcast = true;
      }
      lastProxySignature.set(row.tournamentId, sig);

      // Only let away-human AI proxy step in AFTER the 20s in-web reminder expires AND >= 4s on current lot
      const msSinceUpdate = row.updatedAt ? now - row.updatedAt.getTime() : 9999;
      if (unavailableSet.size > 0 && msSinceUpdate >= 4000) {
        const placed = await runAiBidsForCurrentLot(row.tournamentId, 1, {
          onlyTeamIds: unavailableSet,
        });
        if (placed > 0) shouldBroadcast = true;
      }

      if (shouldBroadcast) {
        broadcastRoom(`tournament:${row.tournamentId}`, 'auction_update', {
          tournamentId: row.tournamentId,
          event: 'proxy_sync',
        });
      }
    } catch {
      // Non-fatal proxy check error
    }
  }
  return hammered;
}

export async function fastForwardAuctionAi(tournamentId: number, maxLots = 15): Promise<number> {
  if (fastForwardingAuctions.has(tournamentId)) {
    return 0;
  }
  fastForwardingAuctions.add(tournamentId);
  let processed = 0;
  try {
    await waitForResolutionSlot(tournamentId, 2000);

    for (let i = 0; i < maxLots; i++) {
      const [state] = await db
        .select()
        .from(auctionStates)
        .where(eq(auctionStates.tournamentId, tournamentId))
        .limit(1);
      if (!state || state.status !== 'active' || !state.currentPlayerId) break;
      await resolveAiBiddingWar(tournamentId);
      const outcome = await resolveCurrentAuctionLot(tournamentId, {
        skipAiCheck: true,
        skipBroadcast: true,
        skipNextLotAi: true,
      });
      if (outcome.skipped) {
        await waitForResolutionSlot(tournamentId, 1500);
        continue;
      }
      processed++;
      if (outcome.completed) break;
    }

    // Guarantee the final landing lot is freshly opened for ALL human & AI teams to bid cleanly
    const [afterState] = await db
      .select()
      .from(auctionStates)
      .where(eq(auctionStates.tournamentId, tournamentId))
      .limit(1);

    if (afterState && afterState.status === 'active' && afterState.currentPlayerId) {
      await db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(auctionStates)
          .where(eq(auctionStates.id, afterState.id))
          .for('update');
        if (!locked || locked.status !== 'active' || !locked.currentPlayerId) return;
        await tx
          .update(auctionStates)
          .set({
            passedTeamIds: [],
            timerEndsAt: new Date(Date.now() + 30 * 1000),
            version: locked.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(auctionStates.id, locked.id));
      });

      // Let AI place initial bids once on the final landing lot (without locking out humans)
      await runAiBidsForCurrentLot(tournamentId, 2);

      // Re-confirm a full fresh countdown & monotonic version bump so every connected client unblocks immediately
      await db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(auctionStates)
          .where(eq(auctionStates.id, afterState.id))
          .for('update');
        if (!locked || locked.status !== 'active' || !locked.currentPlayerId) return;
        const minTimer = Date.now() + 28 * 1000;
        const currentTimer = locked.timerEndsAt ? locked.timerEndsAt.getTime() : 0;
        await tx
          .update(auctionStates)
          .set({
            passedTeamIds: [],
            timerEndsAt: currentTimer < minTimer ? new Date(Date.now() + 30 * 1000) : locked.timerEndsAt,
            version: locked.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(auctionStates.id, locked.id));
      });
    }

    // Emit ONE single authoritative broadcast so clients don't race out-of-order fetches
    broadcastRoom(`tournament:${tournamentId}`, 'auction_update', {
      tournamentId,
      event: 'fast_forward',
      processed,
    });
    return processed;
  } finally {
    fastForwardingAuctions.delete(tournamentId);
  }
}

export async function completeAuctionAndScheduleLeague(tournamentId: number): Promise<void> {
  clearTournamentPhaseReminders('auction', tournamentId);
  await db.transaction(async (tx) => {
    const [tournament] = await tx
      .select()
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId))
      .limit(1);
    if (!tournament) return;

    const teams = await tx
      .select({
        team: tournamentTeams,
        franchiseCode: franchises.code,
      })
      .from(tournamentTeams)
      .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
      .where(eq(tournamentTeams.tournamentId, tournamentId));
    const participatingCodes = new Set(teams.map((t) => t.franchiseCode));

    const takenRows = await tx
      .select()
      .from(tournamentSquadPlayers)
      .where(eq(tournamentSquadPlayers.tournamentId, tournamentId));
    const takenSet = new Set(takenRows.map((r) => r.playerId));

    const allPlayers = await tx.select().from(players);
    const eligiblePlayers = allPlayers.filter((p) => {
      if (takenSet.has(p.id)) return false;
      if (tournament.aiFillEmptyTeams === false) {
        return Boolean(p.defaultFranchiseCode && participatingCodes.has(p.defaultFranchiseCode));
      }
      return true;
    });
    const remainingPool = shuffleIds(eligiblePlayers.map((p) => p.id));
    const playerById = new Map(allPlayers.map((p) => [p.id, p]));

    // Strategic emergency signing if any franchise is still short of minSquadSize (fills missing roles first)
    const usedEmergency = new Set<number>();
    const availableEmergency = remainingPool
      .map((id) => playerById.get(id))
      .filter((p): p is (typeof allPlayers)[number] => Boolean(p));

    for (const { team } of teams) {
      const teamSquad = takenRows
        .filter((r) => r.teamId === team.id)
        .map((r) => playerById.get(r.playerId)!)
        .filter(Boolean);
      let overseas = teamSquad.filter((p) => p.isOverseas).length;

      while (teamSquad.length < tournament.minSquadSize) {
        const needWk = !teamSquad.some((p) => p.role === 'wicketkeeper');
        const needBowl = teamSquad.filter((p) => p.role === 'bowler').length < 4;
        const needBat = teamSquad.filter((p) => p.role === 'batter').length < 4;
        const preferredRole = needWk ? 'wicketkeeper' : needBowl ? 'bowler' : needBat ? 'batter' : null;

        let idx = availableEmergency.findIndex(
          (p) =>
            !usedEmergency.has(p.id) &&
            (!p.isOverseas || overseas < tournament.maxOverseas) &&
            (!preferredRole || p.role === preferredRole),
        );
        if (idx === -1) {
          idx = availableEmergency.findIndex(
            (p) => !usedEmergency.has(p.id) && (!p.isOverseas || overseas < tournament.maxOverseas),
          );
        }
        if (idx === -1) break;
        const candidate = availableEmergency[idx];
        usedEmergency.add(candidate.id);

        await tx
          .insert(tournamentSquadPlayers)
          .values({
            tournamentId,
            teamId: team.id,
            playerId: candidate.id,
            acquisitionType: 'emergency',
            priceLakhs: Math.min(team.purseRemainingLakhs, 30),
          })
          .onConflictDoNothing();
        teamSquad.push(candidate);
        if (candidate.isOverseas) overseas++;
      }

      // Assign default captain & wicketkeeper if missing
      const sorted = [...teamSquad].sort((a, b) => b.overallRating - a.overallRating);
      const keeper = teamSquad.find((p) => p.role === 'wicketkeeper') ?? sorted[0];
      await tx
        .update(tournamentTeams)
        .set({
          captainPlayerId: team.captainPlayerId ?? sorted[0]?.id ?? null,
          keeperPlayerId: team.keeperPlayerId ?? keeper?.id ?? null,
        })
        .where(eq(tournamentTeams.id, team.id));
    }

    await tx
      .update(auctionStates)
      .set({ status: 'completed', timerEndsAt: null, updatedAt: new Date() })
      .where(eq(auctionStates.tournamentId, tournamentId));

    await tx
      .update(tournaments)
      .set({ status: 'league', updatedAt: new Date() })
      .where(eq(tournaments.id, tournamentId));
  });

  await generateLeagueFixtures(tournamentId);
  broadcastRoom(`tournament:${tournamentId}`, 'tournament_update', {
    tournamentId,
    status: 'league',
  });
}
