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
import { aiShouldBid, type AuctionMarketContext } from './ai-manager.ts';
import { isSpinBowler } from './cricket-engine.ts';
import { nextBidIncrementLakhs } from '../lib/format.ts';
import { getAuctionBlock, getAuctionBlockRank } from '../lib/auction-blocks.ts';
import { broadcastRoom, broadcastUser } from './ws-hub.ts';
import { generateLeagueFixtures } from './schedule-service.ts';

const resolvingAuctions = new Set<number>();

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

  const takenRows = await db
    .select({ playerId: tournamentSquadPlayers.playerId })
    .from(tournamentSquadPlayers)
    .where(eq(tournamentSquadPlayers.tournamentId, tournamentId));
  const takenIds = takenRows.map((r) => r.playerId);

  const pool =
    takenIds.length > 0
      ? await db.select().from(players).where(notInArray(players.id, takenIds))
      : await db.select().from(players);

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
      status: firstPlayerId ? 'active' : 'completed',
      round: 1,
      nominationOrder,
      currentIndex: 0,
      currentPlayerId: firstPlayerId,
      currentBidLakhs: firstPlayer?.basePriceLakhs ?? 0,
      currentBidderTeamId: null,
      passedTeamIds: [],
      timerEndsAt: firstPlayerId ? new Date(Date.now() + 30 * 1000) : null,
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

  // Trigger initial AI interest check so the auction feels alive right away
  await runAiBidsForCurrentLot(tournamentId);
  broadcastRoom(`tournament:${tournamentId}`, 'auction_update', { tournamentId });

  // Push real-time OS/in-app notification bar alert to every human franchise owner!
  const humanOwners = await db
    .select({ ownerUserId: tournamentTeams.ownerUserId })
    .from(tournamentTeams)
    .where(eq(tournamentTeams.tournamentId, tournamentId));
  const notified = new Set<number>();
  for (const row of humanOwners) {
    if (row.ownerUserId && !notified.has(row.ownerUserId)) {
      notified.add(row.ownerUserId);
      broadcastUser(row.ownerUserId, 'auction_notification', {
        tournamentId,
        tournamentName: tRow?.name ?? 'League',
        title: `Mega Auction LIVE · ${tRow?.name ?? 'POWERPLAY'}`,
        body: firstPlayer
          ? `Block 1 (${getAuctionBlock(firstPlayer)}) started! ${firstPlayer.name} is on the block.`
          : 'Mega Auction has begun — join the hall now!',
        path: `/tournaments/${tournamentId}?tab=auction`,
      });
    }
  }
  return created;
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
    .limit(20);

  const squadCounts = await db
    .select({
      teamId: tournamentSquadPlayers.teamId,
      count: sql<number>`count(*)::int`,
      overseasCount: sql<number>`sum(case when ${players.isOverseas} then 1 else 0 end)::int`,
      keepersCount: sql<number>`sum(case when ${players.role} = 'wicketkeeper' then 1 else 0 end)::int`,
    })
    .from(tournamentSquadPlayers)
    .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
    .where(eq(tournamentSquadPlayers.tournamentId, tournamentId))
    .groupBy(tournamentSquadPlayers.teamId);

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

  const soldRows = await db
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
    recentBids,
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
    if (!state || state.status !== 'active' || !state.currentPlayerId) {
      throw new Error('No active auction lot right now.');
    }
    if (state.timerEndsAt && state.timerEndsAt.getTime() < Date.now() - 1500) {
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

export async function runAiBidsForCurrentLot(tournamentId: number, maxRounds = 3): Promise<number> {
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

    const teamSnapshots = await getTeamAiSnapshot(tournamentId, tournament);
    const aiTeams = teamSnapshots.filter(
      (t) =>
        (t.row.isAi || t.row.aiTakeoverActive) &&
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
  let shouldResolve = false;

  await db.transaction(async (tx) => {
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

    // If all human teams passed and no higher AI bid exists, auto-hammer the lot!
    const allTeams = await tx
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.tournamentId, tournamentId));
    const activeHumans = allTeams.filter((t) => !t.isAi && !t.aiTakeoverActive);
    const remainingHumans = activeHumans.filter(
      (t) => !updatedPassed.includes(t.id) && t.id !== state.currentBidderTeamId,
    );
    if (remainingHumans.length === 0) {
      shouldResolve = true;
    }
  });

  if (shouldResolve) {
    await runAiBidsForCurrentLot(tournamentId, 4);
    await resolveCurrentAuctionLot(tournamentId);
  } else {
    await runAiBidsForCurrentLot(tournamentId, 2);
    broadcastRoom(`tournament:${tournamentId}`, 'auction_update', { tournamentId });
  }
}

export interface ResolveLotOptions {
  onlyIfExpired?: boolean;
  skipAiCheck?: boolean;
  expectedPlayerId?: number;
}

export async function resolveCurrentAuctionLot(tournamentId: number, opts: ResolveLotOptions = {}) {
  if (resolvingAuctions.has(tournamentId)) {
    return { skipped: true, lotResult: 'unsold' as const, nextPlayerId: null, completed: false };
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
      await runAiBidsForCurrentLot(tournamentId, 2);
      broadcastRoom(`tournament:${tournamentId}`, 'auction_update', {
        tournamentId,
        event: 'hammer',
        ...outcome,
      });
    }
    return outcome;
  } finally {
    resolvingAuctions.delete(tournamentId);
  }
}

export async function sweepExpiredAuctionLots(): Promise<number> {
  const expired = await db
    .select({ tournamentId: auctionStates.tournamentId })
    .from(auctionStates)
    .where(and(eq(auctionStates.status, 'active'), lte(auctionStates.timerEndsAt, new Date())));
  let hammered = 0;
  for (const row of expired) {
    try {
      const res = await resolveCurrentAuctionLot(row.tournamentId, {
        onlyIfExpired: true,
        skipAiCheck: true,
      });
      if (!res.skipped) hammered++;
    } catch {
      // Keep sweeping other auctions even if one fails transiently
    }
  }
  return hammered;
}

export async function fastForwardAuctionAi(tournamentId: number, maxLots = 15): Promise<number> {
  let processed = 0;
  for (let i = 0; i < maxLots; i++) {
    const [state] = await db
      .select()
      .from(auctionStates)
      .where(eq(auctionStates.tournamentId, tournamentId))
      .limit(1);
    if (!state || state.status !== 'active') break;
    await runAiBidsForCurrentLot(tournamentId, 6);
    await resolveCurrentAuctionLot(tournamentId);
    processed++;
  }
  return processed;
}

export async function completeAuctionAndScheduleLeague(tournamentId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [tournament] = await tx
      .select()
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId))
      .limit(1);
    if (!tournament) return;

    const teams = await tx
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.tournamentId, tournamentId));

    const takenRows = await tx
      .select()
      .from(tournamentSquadPlayers)
      .where(eq(tournamentSquadPlayers.tournamentId, tournamentId));
    const takenSet = new Set(takenRows.map((r) => r.playerId));

    const allPlayers = await tx.select().from(players);
    const remainingPool = shuffleIds(allPlayers.filter((p) => !takenSet.has(p.id)).map((p) => p.id));
    const playerById = new Map(allPlayers.map((p) => [p.id, p]));

    // Strategic emergency signing if any franchise is still short of minSquadSize (fills missing roles first)
    const usedEmergency = new Set<number>();
    const availableEmergency = remainingPool
      .map((id) => playerById.get(id))
      .filter((p): p is (typeof allPlayers)[number] => Boolean(p));

    for (const team of teams) {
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
