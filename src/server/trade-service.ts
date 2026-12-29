import { db } from '../db/index.ts';
import {
  franchises,
  matches,
  players,
  playerTrades,
  tournaments,
  tournamentSquadPlayers,
  tournamentTeams,
} from '../db/schema.ts';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { evaluateAiTrade, evaluateSquadBalance } from './ai-manager.ts';
import { broadcastRoom, broadcastUser } from './ws-hub.ts';

export interface TradeWindowState {
  open: boolean;
  reason: string;
  closedByHost: boolean;
  leagueMatchesStarted: boolean;
  startedMatchesCount: number;
  playoffsStarted: boolean;
  playoffMatchesCount: number;
}

export async function getTradeWindowState(tournamentId: number): Promise<TradeWindowState> {
  const [t] = await db
    .select({
      status: tournaments.status,
      tradeWindowClosedByHost: tournaments.tradeWindowClosedByHost,
    })
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId))
    .limit(1);

  if (!t) {
    return {
      open: false,
      reason: 'Tournament not found.',
      closedByHost: false,
      leagueMatchesStarted: false,
      startedMatchesCount: 0,
      playoffsStarted: false,
      playoffMatchesCount: 0,
    };
  }

  const startedRows = await db
    .select({ id: matches.id, stage: matches.stage })
    .from(matches)
    .where(
      and(
        eq(matches.tournamentId, tournamentId),
        inArray(matches.status, ['toss', 'in_progress', 'completed']),
      ),
    );
  const startedMatchesCount = startedRows.filter((m) => m.stage === 'league').length;
  const leagueMatchesStarted = startedMatchesCount > 0;
  const playoffMatchesCount = startedRows.filter((m) => m.stage !== 'league').length;
  const playoffsStarted =
    t.status === 'playoffs' || t.status === 'completed' || playoffMatchesCount > 0;

  if (playoffsStarted) {
    return {
      open: false,
      reason: 'Trade Window is CLOSED — automatically locked once playoff matches began.',
      closedByHost: t.tradeWindowClosedByHost,
      leagueMatchesStarted,
      startedMatchesCount,
      playoffsStarted: true,
      playoffMatchesCount,
    };
  }
  if (t.status !== 'league') {
    return {
      open: false,
      reason: 'Trade Window opens after squads are finalized and stays open until the creator closes it or playoffs begin.',
      closedByHost: t.tradeWindowClosedByHost,
      leagueMatchesStarted,
      startedMatchesCount,
      playoffsStarted: false,
      playoffMatchesCount: 0,
    };
  }
  if (t.tradeWindowClosedByHost) {
    return {
      open: false,
      reason: 'Trade Window was closed by the tournament creator. It can be reopened anytime before playoffs start.',
      closedByHost: true,
      leagueMatchesStarted,
      startedMatchesCount,
      playoffsStarted: false,
      playoffMatchesCount: 0,
    };
  }
  return {
    open: true,
    reason: 'Trade Window is OPEN — swap players with participating franchises until the creator closes trades or playoffs begin.',
    closedByHost: false,
    leagueMatchesStarted,
    startedMatchesCount,
    playoffsStarted: false,
    playoffMatchesCount: 0,
  };
}

export async function setTradeWindowClosedByHost(
  tournamentId: number,
  closed: boolean,
): Promise<TradeWindowState> {
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!t) throw new Error('Tournament not found.');
  if (t.status !== 'league') {
    throw new Error('The creator can only manage the trade window after squads are finalized and before playoffs begin.');
  }

  const current = await getTradeWindowState(tournamentId);
  if (!closed && current.playoffsStarted) {
    throw new Error('Cannot reopen the trade window because playoff matches have already started.');
  }

  await db
    .update(tournaments)
    .set({ tradeWindowClosedByHost: closed, updatedAt: new Date() })
    .where(eq(tournaments.id, tournamentId));

  // If closing the window, cleanly expire pending offers so owners aren't prompted with stale alerts
  if (closed) {
    await db
      .update(playerTrades)
      .set({
        status: 'cancelled',
        message: 'Expired — tournament creator closed the trade window.',
        resolvedAt: new Date(),
      })
      .where(and(eq(playerTrades.tournamentId, tournamentId), eq(playerTrades.status, 'pending')));
  }

  const updatedState = await getTradeWindowState(tournamentId);
  broadcastRoom(`tournament:${tournamentId}`, 'tournament_update', {
    tournamentId,
    tradeWindow: updatedState,
  });
  return updatedState;
}

async function loadTeamSquadWithPlayers(tournamentId: number, teamId: number) {
  const rows = await db
    .select({ p: players, squadRow: tournamentSquadPlayers })
    .from(tournamentSquadPlayers)
    .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
    .where(and(eq(tournamentSquadPlayers.tournamentId, tournamentId), eq(tournamentSquadPlayers.teamId, teamId)));
  return rows;
}

export async function listTournamentTrades(tournamentId: number) {
  const rows = await db
    .select()
    .from(playerTrades)
    .where(eq(playerTrades.tournamentId, tournamentId))
    .orderBy(desc(playerTrades.id))
    .limit(60);

  if (rows.length === 0) return [];
  const allP = await db.select().from(players);
  const pMap = new Map(allP.map((p) => [p.id, p]));

  return rows.map((r) => ({
    id: r.id,
    tournamentId: r.tournamentId,
    fromTeamId: r.fromTeamId,
    toTeamId: r.toTeamId,
    offeredPlayers: r.offeredPlayerIds.map((id) => pMap.get(id)).filter((p): p is typeof allP[number] => Boolean(p)),
    requestedPlayers: r.requestedPlayerIds.map((id) => pMap.get(id)).filter((p): p is typeof allP[number] => Boolean(p)),
    cashDiffLakhs: r.cashDiffLakhs,
    status: r.status,
    initiatedBy: r.initiatedBy,
    message: r.message,
    createdAt: r.createdAt,
    resolvedAt: r.resolvedAt,
  }));
}

export async function listPendingTradeNotificationsForUser(userId: number) {
  const myTeams = await db
    .select({ team: tournamentTeams, franchise: franchises, tournament: tournaments })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .innerJoin(tournaments, eq(tournamentTeams.tournamentId, tournaments.id))
    .where(eq(tournamentTeams.ownerUserId, userId));

  if (myTeams.length === 0) return { incoming: [], recent: [] };

  const myTeamIds = myTeams.map((t) => t.team.id);
  const myTeamMeta = new Map(myTeams.map((t) => [t.team.id, t]));
  const tournamentIds = Array.from(new Set(myTeams.map((t) => t.tournament.id)));

  const allTradeRows = await db
    .select()
    .from(playerTrades)
    .where(inArray(playerTrades.tournamentId, tournamentIds))
    .orderBy(desc(playerTrades.id))
    .limit(120);

  if (allTradeRows.length === 0) return { incoming: [], recent: [] };

  const allTeamsRows = await db
    .select({ team: tournamentTeams, franchise: franchises })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .where(inArray(tournamentTeams.tournamentId, tournamentIds));
  const teamCodeMap = new Map(allTeamsRows.map((tr) => [tr.team.id, tr.franchise]));

  const allPlayers = await db.select().from(players);
  const pMap = new Map(allPlayers.map((p) => [p.id, p]));

  const formatRow = (r: typeof allTradeRows[number]) => {
    const meta = myTeamMeta.get(r.toTeamId) ?? myTeamMeta.get(r.fromTeamId);
    const fromFr = teamCodeMap.get(r.fromTeamId);
    const toFr = teamCodeMap.get(r.toTeamId);
    return {
      id: r.id,
      tournamentId: r.tournamentId,
      tournamentName: meta?.tournament.name ?? 'League',
      tournamentStatus: meta?.tournament.status ?? 'league',
      fromTeamId: r.fromTeamId,
      toTeamId: r.toTeamId,
      fromFranchiseCode: fromFr?.code ?? 'TEAM',
      fromFranchiseName: fromFr?.shortName ?? 'Franchise',
      fromFranchiseColor: fromFr?.primaryColor ?? '#0D6E4F',
      toFranchiseCode: toFr?.code ?? 'TEAM',
      toFranchiseName: toFr?.shortName ?? 'Franchise',
      offeredPlayers: r.offeredPlayerIds
        .map((id) => pMap.get(id))
        .filter((p): p is typeof allPlayers[number] => Boolean(p))
        .map((p) => ({ id: p.id, name: p.name, overallRating: p.overallRating, role: p.role })),
      requestedPlayers: r.requestedPlayerIds
        .map((id) => pMap.get(id))
        .filter((p): p is typeof allPlayers[number] => Boolean(p))
        .map((p) => ({ id: p.id, name: p.name, overallRating: p.overallRating, role: p.role })),
      cashDiffLakhs: r.cashDiffLakhs,
      status: r.status,
      initiatedBy: r.initiatedBy,
      message: r.message,
      createdAt: r.createdAt,
      resolvedAt: r.resolvedAt,
      isIncoming: myTeamIds.includes(r.toTeamId),
    };
  };

  const startedPlayoffMatches = await db
    .select({ tournamentId: matches.tournamentId, stage: matches.stage })
    .from(matches)
    .where(
      and(
        inArray(matches.tournamentId, tournamentIds),
        inArray(matches.status, ['toss', 'in_progress', 'completed']),
      ),
    );
  const playoffsStartedTournamentSet = new Set(
    startedPlayoffMatches.filter((m) => m.stage !== 'league').map((m) => m.tournamentId),
  );

  const incoming = allTradeRows
    .filter((r) => r.status === 'pending' && myTeamIds.includes(r.toTeamId))
    .filter((r) => {
      const t = myTeamMeta.get(r.toTeamId)?.tournament;
      return Boolean(t && t.status === 'league' && !t.tradeWindowClosedByHost && !playoffsStartedTournamentSet.has(t.id));
    })
    .map(formatRow);

  const recent = allTradeRows
    .filter(
      (r) =>
        r.status !== 'pending' &&
        (myTeamIds.includes(r.toTeamId) || myTeamIds.includes(r.fromTeamId)),
    )
    .slice(0, 10)
    .map(formatRow);

  return { incoming, recent };
}

async function executeTradeSwapTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  trade: typeof playerTrades.$inferSelect,
  tournament: typeof tournaments.$inferSelect,
) {
  const [fromTeam] = await tx
    .select()
    .from(tournamentTeams)
    .where(eq(tournamentTeams.id, trade.fromTeamId))
    .for('update');
  const [toTeam] = await tx
    .select()
    .from(tournamentTeams)
    .where(eq(tournamentTeams.id, trade.toTeamId))
    .for('update');
  if (!fromTeam || !toTeam) throw new Error('One of the franchises is no longer available.');

  if (fromTeam.purseRemainingLakhs - trade.cashDiffLakhs < 0) {
    throw new Error('Proposing franchise does not have enough purse remaining.');
  }
  if (toTeam.purseRemainingLakhs + trade.cashDiffLakhs < 0) {
    throw new Error('Receiving franchise does not have enough purse remaining.');
  }

  // Confirm all players still belong to expected teams
  const offeredRows = await tx
    .select({ row: tournamentSquadPlayers, p: players })
    .from(tournamentSquadPlayers)
    .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
    .where(
      and(
        eq(tournamentSquadPlayers.tournamentId, tournament.id),
        eq(tournamentSquadPlayers.teamId, fromTeam.id),
        inArray(tournamentSquadPlayers.playerId, trade.offeredPlayerIds),
      ),
    );
  const requestedRows = await tx
    .select({ row: tournamentSquadPlayers, p: players })
    .from(tournamentSquadPlayers)
    .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
    .where(
      and(
        eq(tournamentSquadPlayers.tournamentId, tournament.id),
        eq(tournamentSquadPlayers.teamId, toTeam.id),
        inArray(tournamentSquadPlayers.playerId, trade.requestedPlayerIds),
      ),
    );

  if (offeredRows.length !== trade.offeredPlayerIds.length) {
    throw new Error('One or more offered players are no longer on that franchise.');
  }
  if (requestedRows.length !== trade.requestedPlayerIds.length) {
    throw new Error('One or more requested players are no longer on that franchise.');
  }

  // Execute ownership transfer
  for (const r of offeredRows) {
    await tx
      .update(tournamentSquadPlayers)
      .set({ teamId: toTeam.id, acquisitionType: 'trade' })
      .where(eq(tournamentSquadPlayers.id, r.row.id));
  }
  for (const r of requestedRows) {
    await tx
      .update(tournamentSquadPlayers)
      .set({ teamId: fromTeam.id, acquisitionType: 'trade' })
      .where(eq(tournamentSquadPlayers.id, r.row.id));
  }

  // Balance purses
  if (trade.cashDiffLakhs !== 0) {
    await tx
      .update(tournamentTeams)
      .set({ purseRemainingLakhs: fromTeam.purseRemainingLakhs - trade.cashDiffLakhs })
      .where(eq(tournamentTeams.id, fromTeam.id));
    await tx
      .update(tournamentTeams)
      .set({ purseRemainingLakhs: toTeam.purseRemainingLakhs + trade.cashDiffLakhs })
      .where(eq(tournamentTeams.id, toTeam.id));
  }

  const [updated] = await tx
    .update(playerTrades)
    .set({ status: 'accepted', resolvedAt: new Date() })
    .where(eq(playerTrades.id, trade.id))
    .returning();
  return updated;
}

export async function proposePlayerTrade(params: {
  tournamentId: number;
  fromTeamId: number;
  toTeamId: number;
  offeredPlayerIds: number[];
  requestedPlayerIds: number[];
  cashDiffLakhs?: number;
  message?: string;
  initiatedBy: 'human' | 'ai';
}) {
  const { tournamentId, fromTeamId, toTeamId, offeredPlayerIds, requestedPlayerIds, initiatedBy } = params;
  const cashDiffLakhs = Math.round(params.cashDiffLakhs ?? 0);
  const message = (params.message ?? '').trim().slice(0, 240);

  if (fromTeamId === toTeamId) throw new Error('Cannot trade with your own franchise.');
  if (offeredPlayerIds.length === 0 || requestedPlayerIds.length === 0) {
    throw new Error('Select at least 1 player to offer and 1 player to request.');
  }
  if (offeredPlayerIds.length > 2 || requestedPlayerIds.length > 2) {
    throw new Error('Maximum 2 players per side in a single trade.');
  }
  if (new Set(offeredPlayerIds).size !== offeredPlayerIds.length || new Set(requestedPlayerIds).size !== requestedPlayerIds.length) {
    throw new Error('Duplicate players are not allowed in a trade.');
  }

  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!t) throw new Error('Tournament not found.');
  const windowState = await getTradeWindowState(tournamentId);
  if (!windowState.open) {
    throw new Error(windowState.reason);
  }

  const teams = await db.select().from(tournamentTeams).where(eq(tournamentTeams.tournamentId, tournamentId));
  const fromTeam = teams.find((x) => x.id === fromTeamId);
  const toTeam = teams.find((x) => x.id === toTeamId);
  if (!fromTeam || !toTeam) throw new Error('Invalid franchises for trade.');

  const fromSquad = await loadTeamSquadWithPlayers(tournamentId, fromTeamId);
  const toSquad = await loadTeamSquadWithPlayers(tournamentId, toTeamId);
  const fromMap = new Map(fromSquad.map((r) => [r.p.id, r.p]));
  const toMap = new Map(toSquad.map((r) => [r.p.id, r.p]));

  const offeredPlayers = offeredPlayerIds.map((id) => fromMap.get(id)).filter((p): p is typeof fromSquad[number]['p'] => Boolean(p));
  const requestedPlayers = requestedPlayerIds.map((id) => toMap.get(id)).filter((p): p is typeof toSquad[number]['p'] => Boolean(p));
  if (offeredPlayers.length !== offeredPlayerIds.length) throw new Error('Offered player(s) do not belong to your squad.');
  if (requestedPlayers.length !== requestedPlayerIds.length) throw new Error('Requested player(s) do not belong to the target squad.');

  if (fromTeam.purseRemainingLakhs - cashDiffLakhs < 0) {
    throw new Error('Your franchise lacks purse funds for that cash adjustment.');
  }

  const targetIsAi = toTeam.isAi || toTeam.aiTakeoverActive;

  if (targetIsAi) {
    const evalRes = evaluateAiTrade({
      receivingSquad: toSquad.map((x) => x.p),
      receivingPurseLakhs: toTeam.purseRemainingLakhs,
      givingPlayers: requestedPlayers,
      receivingPlayers: offeredPlayers,
      cashReceivedLakhs: cashDiffLakhs,
      maxOverseas: t.maxOverseas,
      minSquadSize: Math.min(11, t.minSquadSize),
      maxSquadSize: Math.max(t.maxSquadSize, toSquad.length + 1),
    });

    const outcome = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(playerTrades)
        .values({
          tournamentId,
          fromTeamId,
          toTeamId,
          offeredPlayerIds,
          requestedPlayerIds,
          cashDiffLakhs,
          status: evalRes.accepted ? 'pending' : 'rejected',
          initiatedBy,
          message: message || evalRes.reason,
          resolvedAt: evalRes.accepted ? null : new Date(),
        })
        .returning();

      if (evalRes.accepted) {
        return await executeTradeSwapTx(tx, inserted, t);
      }
      return inserted;
    });

    broadcastRoom(`tournament:${tournamentId}`, 'tournament_update', { tournamentId });
    return { trade: outcome, accepted: evalRes.accepted, reason: evalRes.reason };
  }

  const [created] = await db
    .insert(playerTrades)
    .values({
      tournamentId,
      fromTeamId,
      toTeamId,
      offeredPlayerIds,
      requestedPlayerIds,
      cashDiffLakhs,
      status: 'pending',
      initiatedBy,
      message,
    })
    .returning();

  broadcastRoom(`tournament:${tournamentId}`, 'tournament_update', { tournamentId });

  if (toTeam.ownerUserId !== null) {
    const [fromFr] = await db.select().from(franchises).where(eq(franchises.id, fromTeam.franchiseId)).limit(1);
    const [toFr] = await db.select().from(franchises).where(eq(franchises.id, toTeam.franchiseId)).limit(1);
    broadcastUser(toTeam.ownerUserId, 'trade_notification', {
      kind: 'incoming',
      id: created.id,
      tournamentId,
      tournamentName: t.name,
      fromTeamId,
      toTeamId,
      fromFranchiseCode: fromFr?.code ?? 'TEAM',
      fromFranchiseName: fromFr?.shortName ?? 'Franchise',
      fromFranchiseColor: fromFr?.primaryColor ?? '#0D6E4F',
      toFranchiseCode: toFr?.code ?? 'TEAM',
      offeredPlayers: offeredPlayers.map((p) => ({ id: p.id, name: p.name, overallRating: p.overallRating, role: p.role })),
      requestedPlayers: requestedPlayers.map((p) => ({ id: p.id, name: p.name, overallRating: p.overallRating, role: p.role })),
      cashDiffLakhs,
      initiatedBy,
      message,
      status: 'pending',
      createdAt: created.createdAt,
    });
  }

  return { trade: created, accepted: null, reason: 'Trade offer sent to franchise owner.' };
}

export async function respondToTrade(tradeId: number, actingTeamId: number, approve: boolean) {
  const result = await db.transaction(async (tx) => {
    const [trade] = await tx.select().from(playerTrades).where(eq(playerTrades.id, tradeId)).for('update');
    if (!trade) throw new Error('Trade offer not found.');
    if (trade.status !== 'pending') throw new Error('This trade offer is no longer pending.');
    if (trade.toTeamId !== actingTeamId) throw new Error('Only the receiving franchise can accept or decline this trade.');

    const [t] = await tx.select().from(tournaments).where(eq(tournaments.id, trade.tournamentId)).limit(1);
    if (!t || t.status !== 'league') {
      throw new Error('Trade window is closed.');
    }

    if (!approve) {
      const [rejected] = await tx
        .update(playerTrades)
        .set({ status: 'rejected', resolvedAt: new Date() })
        .where(eq(playerTrades.id, tradeId))
        .returning();
      return { trade: rejected, accepted: false };
    }

    if (t.tradeWindowClosedByHost) {
      throw new Error('Trade window was closed by the tournament creator.');
    }
    const startedMatchRows = await tx
      .select({ id: matches.id, stage: matches.stage })
      .from(matches)
      .where(
        and(
          eq(matches.tournamentId, t.id),
          inArray(matches.status, ['toss', 'in_progress', 'completed']),
        ),
      );
    if (startedMatchRows.some((m) => m.stage !== 'league')) {
      throw new Error('Trade window is closed — playoff matches have already started.');
    }

    const accepted = await executeTradeSwapTx(tx, trade, t);
    return { trade: accepted, accepted: true };
  });

  broadcastRoom(`tournament:${result.trade.tournamentId}`, 'tournament_update', {
    tournamentId: result.trade.tournamentId,
  });

  // Notify the proposing franchise owner about the decision in real time
  const [fromTeam] = await db
    .select({ ownerUserId: tournamentTeams.ownerUserId, franchiseId: tournamentTeams.franchiseId })
    .from(tournamentTeams)
    .where(eq(tournamentTeams.id, result.trade.fromTeamId))
    .limit(1);
  const [toTeam] = await db
    .select({ ownerUserId: tournamentTeams.ownerUserId, franchiseId: tournamentTeams.franchiseId })
    .from(tournamentTeams)
    .where(eq(tournamentTeams.id, result.trade.toTeamId))
    .limit(1);
  if (fromTeam?.ownerUserId) {
    const [toFr] = toTeam
      ? await db.select().from(franchises).where(eq(franchises.id, toTeam.franchiseId)).limit(1)
      : [null];
    const [tRow] = await db
      .select({ name: tournaments.name })
      .from(tournaments)
      .where(eq(tournaments.id, result.trade.tournamentId))
      .limit(1);
    broadcastUser(fromTeam.ownerUserId, 'trade_notification', {
      kind: 'resolved',
      id: result.trade.id,
      tournamentId: result.trade.tournamentId,
      tournamentName: tRow?.name ?? 'League',
      status: result.accepted ? 'accepted' : 'rejected',
      fromFranchiseName: toFr?.shortName ?? 'Franchise',
      fromFranchiseCode: toFr?.code ?? 'TEAM',
      message: result.accepted
        ? `${toFr?.shortName ?? 'Franchise'} accepted your trade offer!`
        : `${toFr?.shortName ?? 'Franchise'} declined your trade offer.`,
    });
  }
  if (toTeam?.ownerUserId) {
    broadcastUser(toTeam.ownerUserId, 'trade_notification', {
      kind: 'refresh',
      id: result.trade.id,
      tournamentId: result.trade.tournamentId,
    });
  }

  return result;
}

export async function cancelTrade(tradeId: number, actingTeamId: number) {
  const [trade] = await db.select().from(playerTrades).where(eq(playerTrades.id, tradeId)).limit(1);
  if (!trade) throw new Error('Trade not found.');
  if (trade.status !== 'pending') throw new Error('Only pending trades can be cancelled.');
  if (trade.fromTeamId !== actingTeamId) throw new Error('Only the proposing franchise can cancel this trade.');

  const [cancelled] = await db
    .update(playerTrades)
    .set({ status: 'cancelled', resolvedAt: new Date() })
    .where(eq(playerTrades.id, tradeId))
    .returning();

  broadcastRoom(`tournament:${trade.tournamentId}`, 'tournament_update', { tournamentId: trade.tournamentId });
  return cancelled;
}

/**
 * Generates realistic live AI-to-AI and AI-to-Human trade proposals during the League stage.
 * AI-to-AI trades execute immediately if mutually fair; AI-to-Human trades appear as pending offers.
 */
export async function generateAiLeagueTrades(tournamentId: number): Promise<{ created: number; executed: number }> {
  const windowState = await getTradeWindowState(tournamentId);
  if (!windowState.open) return { created: 0, executed: 0 };
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!t) return { created: 0, executed: 0 };

  const teamRows = await db
    .select({ team: tournamentTeams, franchise: franchises })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .where(eq(tournamentTeams.tournamentId, tournamentId));

  const existingPending = await db
    .select()
    .from(playerTrades)
    .where(and(eq(playerTrades.tournamentId, tournamentId), eq(playerTrades.status, 'pending')));

  const aiTeams = teamRows.filter((tr) => tr.team.isAi || tr.team.aiTakeoverActive);
  if (aiTeams.length === 0) return { created: 0, executed: 0 };

  let created = 0;
  let executed = 0;

  // Load squads for all teams so AI can build rich multi-style trade packages
  const squadCache = new Map<number, Awaited<ReturnType<typeof loadTeamSquadWithPlayers>>>();
  for (const tr of teamRows) {
    squadCache.set(tr.team.id, await loadTeamSquadWithPlayers(tournamentId, tr.team.id));
  }

  const pickStrategicTradePair = (
    fromSquad: typeof squadCache extends Map<number, infer V> ? V : never,
    toSquad: typeof squadCache extends Map<number, infer V> ? V : never,
    fromPurse: number,
    toPurse: number,
    avoidIds: Set<number>,
  ) => {
    const fAll = fromSquad.map((x) => x.p);
    const tAll = toSquad.map((x) => x.p);
    const fProfile = evaluateSquadBalance(fAll);
    const tProfile = evaluateSquadBalance(tAll);

    // Protect each team's top cornerstone + sole specialist wicketkeeper
    const fTopId = [...fAll].sort((a, b) => b.overallRating - a.overallRating)[0]?.id;
    const tTopId = [...tAll].sort((a, b) => b.overallRating - a.overallRating)[0]?.id;

    const fCandidates = fAll.filter((p) => {
      if (avoidIds.has(p.id) || p.overallRating < 72) return false;
      if (p.id === fTopId && p.overallRating >= 88) return false;
      if (p.role === 'wicketkeeper' && fProfile.counts.wicketkeeper <= 1) return false;
      return true;
    });
    const tCandidates = tAll.filter((p) => {
      if (avoidIds.has(p.id) || p.overallRating < 72) return false;
      if (p.id === tTopId && p.overallRating >= 88) return false;
      if (p.role === 'wicketkeeper' && tProfile.counts.wicketkeeper <= 1) return false;
      return true;
    });

    let best: {
      offer: (typeof fAll)[number];
      request: (typeof tAll)[number];
      cashSwing: number;
      score: number;
      tag: string;
    } | null = null;

    for (const fp of fCandidates) {
      const fSurplusBonus = -(fProfile.roleNeeds[fp.role] ?? 0); // Higher when giving surplus
      for (const tp of tCandidates) {
        if (tp.id === fp.id) continue;
        if (Math.abs(tp.overallRating - fp.overallRating) > 6) continue;
        // Skip pointless same-role swap unless meaningful skill upgrade or overseas swap
        if (tp.role === fp.role && tp.isOverseas === fp.isOverseas && tp.overallRating <= fp.overallRating + 1) continue;

        const osValidFrom = fProfile.counts.overseas - (fp.isOverseas ? 1 : 0) + (tp.isOverseas ? 1 : 0) <= t.maxOverseas;
        const osValidTo = tProfile.counts.overseas - (tp.isOverseas ? 1 : 0) + (fp.isOverseas ? 1 : 0) <= t.maxOverseas;
        if (!osValidFrom || !osValidTo) continue;

        const fNeedGain = fProfile.roleNeeds[tp.role] ?? 0;
        const tNeedGain = tProfile.roleNeeds[fp.role] ?? 0;
        const tSurplusBonus = -(tProfile.roleNeeds[tp.role] ?? 0);

        const ratingGap = tp.overallRating - fp.overallRating;
        const suggestedCash = ratingGap > 0 ? Math.min(Math.min(350, fromPurse), ratingGap * 75) : 0;
        // Ensure both teams actually benefit strategically
        const winWinScore = fNeedGain * 2.2 + tNeedGain * 1.8 + fSurplusBonus * 1.0 + tSurplusBonus * 0.8 + (suggestedCash / 100) * 0.4;
        if (winWinScore < 1.2) continue;

        // Validate sender AI actually approves this swap for itself
        const selfEval = evaluateAiTrade({
          receivingSquad: fAll,
          receivingPurseLakhs: fromPurse,
          givingPlayers: [fp],
          receivingPlayers: [tp],
          cashReceivedLakhs: -suggestedCash,
          maxOverseas: t.maxOverseas,
          minSquadSize: Math.min(11, t.minSquadSize),
          maxSquadSize: Math.max(t.maxSquadSize, fAll.length + 1),
        });
        if (!selfEval.accepted) continue;

        const jitter = ((fp.id * 13 + tp.id * 29) % 100) / 100;
        const total = winWinScore + selfEval.score * 0.35 + jitter;
        if (!best || total > best.score) {
          const tag =
            tp.role === 'wicketkeeper'
              ? 'fill a wicketkeeper slot'
              : tp.role === 'bowler'
                ? 'strengthen their bowling attack'
                : tp.role === 'all_rounder'
                  ? 'boost all-round balance'
                  : 'sharpen batting depth';
          best = { offer: fp, request: tp, cashSwing: suggestedCash, score: total, tag };
        }
      }
    }
    // Check receiver AI isn't losing obvious trash value
    if (best && toPurse + best.cashSwing < 0) best.cashSwing = 0;
    return best;
  };

  const tradeBlurbs = [
    (fromCode: string, offer: string, req: string, tag: string) =>
      `${fromCode} wants to ${tag} before matches begin — offering ${offer} for ${req}.`,
    (fromCode: string, offer: string, req: string, tag: string) =>
      `Strategic pitch from ${fromCode}: moving surplus ${offer} to ${tag} with ${req}.`,
    (fromCode: string, offer: string, req: string, tag: string) =>
      `Pre-league window deal: ${fromCode} targets ${req} to ${tag}, putting ${offer} on the table.`,
  ];

  const usedPlayerIds = new Set<number>(
    existingPending.flatMap((p) => [...p.offeredPlayerIds, ...p.requestedPlayerIds]),
  );

  // Attempt up to 2 strategic surplus-for-need AI -> AI trades per cycle
  if (aiTeams.length >= 2) {
    let aiTradesDone = 0;
    const shuffledAi = [...aiTeams].sort(() => Math.random() - 0.5);
    for (let i = 0; i < shuffledAi.length && aiTradesDone < 2; i++) {
      const from = shuffledAi[i];
      const to = shuffledAi[(i + 1) % shuffledAi.length];
      if (!from || !to || from.team.id === to.team.id) continue;
      const pair = pickStrategicTradePair(
        squadCache.get(from.team.id) ?? [],
        squadCache.get(to.team.id) ?? [],
        from.team.purseRemainingLakhs,
        to.team.purseRemainingLakhs,
        usedPlayerIds,
      );
      if (!pair) continue;
      try {
        const msgFn = tradeBlurbs[Math.floor(Math.random() * tradeBlurbs.length)];
        const res = await proposePlayerTrade({
          tournamentId,
          fromTeamId: from.team.id,
          toTeamId: to.team.id,
          offeredPlayerIds: [pair.offer.id],
          requestedPlayerIds: [pair.request.id],
          cashDiffLakhs: pair.cashSwing,
          message: msgFn(from.franchise.code, pair.offer.name, pair.request.name, pair.tag),
          initiatedBy: 'ai',
        });
        usedPlayerIds.add(pair.offer.id);
        usedPlayerIds.add(pair.request.id);
        created++;
        aiTradesDone++;
        if (res.accepted) executed++;
      } catch {
        // Skip invalid candidate
      }
    }
  }

  // Attempt up to 2 strategic AI -> Human pending offers per human owner (max 4 open pending AI offers each)
  const humanTeams = teamRows.filter(
    (tr) => !tr.team.isAi && !tr.team.aiTakeoverActive && tr.team.ownerUserId !== null,
  );
  for (const h of humanTeams) {
    const pendingCount = existingPending.filter((p) => p.toTeamId === h.team.id && p.initiatedBy === 'ai').length;
    const slotsToFill = Math.min(2, Math.max(0, 4 - pendingCount));
    if (slotsToFill <= 0) continue;

    const shuffledSenders = [...aiTeams].sort(() => Math.random() - 0.5);
    let sent = 0;
    for (const sender of shuffledSenders) {
      if (sent >= slotsToFill) break;
      const pair = pickStrategicTradePair(
        squadCache.get(sender.team.id) ?? [],
        squadCache.get(h.team.id) ?? [],
        sender.team.purseRemainingLakhs,
        h.team.purseRemainingLakhs,
        usedPlayerIds,
      );
      if (!pair) continue;
      try {
        const msgFn = tradeBlurbs[Math.floor(Math.random() * tradeBlurbs.length)];
        await proposePlayerTrade({
          tournamentId,
          fromTeamId: sender.team.id,
          toTeamId: h.team.id,
          offeredPlayerIds: [pair.offer.id],
          requestedPlayerIds: [pair.request.id],
          cashDiffLakhs: pair.cashSwing,
          message: msgFn(sender.franchise.shortName, pair.offer.name, pair.request.name, pair.tag),
          initiatedBy: 'ai',
        });
        usedPlayerIds.add(pair.offer.id);
        usedPlayerIds.add(pair.request.id);
        created++;
        sent++;
      } catch {
        // Skip invalid candidate
      }
    }
  }

  return { created, executed };
}
