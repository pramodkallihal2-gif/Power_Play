import { db } from '../db/index.ts';
import {
  franchises,
  matchDeliveries,
  matches,
  matchLineups,
  playerMatchStats,
  players,
  tournaments,
  tournamentSquadPlayers,
  tournamentTeams,
  type MatchLiveState,
} from '../db/schema.ts';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  computeNrr,
  createInitialInningsState,
  hashSeedToUint32,
  isSpinBowler,
  maxOversPerBowler,
  nextRand,
  simulateDelivery,
  type SimPlayer,
} from './cricket-engine.ts';
import {
  chooseAiFieldSetting,
  chooseAiNextBatter,
  chooseAiNextBowler,
  chooseAiOpeners,
  chooseAiTossDecision,
  selectAiPlayingXi,
} from './ai-manager.ts';
import {
  buildFieldPreset,
  enforceFieldRules,
  inferPresetFromSlots,
  validateFieldPlacement,
  type FieldPlacement,
  type FieldPreset,
} from '../lib/fielding.ts';
import { broadcastRoom } from './ws-hub.ts';
import { maybeAdvancePlayoffs } from './schedule-service.ts';
import { generateAiLeagueTrades } from './trade-service.ts';
import { formatOvers } from '../lib/format.ts';

async function loadTeamSquad(tournamentId: number, teamId: number): Promise<SimPlayer[]> {
  const rows = await db
    .select({ p: players })
    .from(tournamentSquadPlayers)
    .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
    .where(and(eq(tournamentSquadPlayers.tournamentId, tournamentId), eq(tournamentSquadPlayers.teamId, teamId)));
  return rows.map((r) => r.p);
}

async function ensureAiLineups(matchId: number, includeHumanFallback = false) {
  const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!match || !match.homeTeamId || !match.awayTeamId) return;

  const teams = await db
    .select()
    .from(tournamentTeams)
    .where(eq(tournamentTeams.tournamentId, match.tournamentId));
  const homeTeam = teams.find((t) => t.id === match.homeTeamId);
  const awayTeam = teams.find((t) => t.id === match.awayTeamId);
  if (!homeTeam || !awayTeam) return;

  const pairs: Array<{ team: typeof homeTeam; isHome: boolean; confirmed: boolean; ready: boolean }> = [
    { team: homeTeam, isHome: true, confirmed: match.homeXiConfirmed, ready: match.homeReady },
    { team: awayTeam, isHome: false, confirmed: match.awayXiConfirmed, ready: match.awayReady },
  ];

  const updates: Partial<typeof matches.$inferInsert> = {};
  for (const pair of pairs) {
    if (pair.team.isAi || pair.team.aiTakeoverActive || includeHumanFallback) {
      if (!pair.confirmed) {
        const squad = await loadTeamSquad(match.tournamentId, pair.team.id);
        if (squad.length >= 11) {
          const xi = selectAiPlayingXi(squad);
          await db
            .insert(matchLineups)
            .values({
              matchId: match.id,
              teamId: pair.team.id,
              playingXiIds: xi.playingXiIds,
              captainId: xi.captainId,
              keeperId: xi.keeperId,
              impactPlayerId: xi.impactPlayerId,
              impactPoolIds: xi.impactPoolIds,
            })
            .onConflictDoUpdate({
              target: [matchLineups.matchId, matchLineups.teamId],
              set: {
                playingXiIds: xi.playingXiIds,
                captainId: xi.captainId,
                keeperId: xi.keeperId,
                impactPlayerId: xi.impactPlayerId,
                impactPoolIds: xi.impactPoolIds,
                confirmedAt: new Date(),
              },
            });
          if (pair.isHome) updates.homeXiConfirmed = true;
          else updates.awayXiConfirmed = true;
        }
      }
      if (!pair.ready) {
        if (pair.isHome) updates.homeReady = true;
        else updates.awayReady = true;
      }
    }
  }

  if (Object.keys(updates).length > 0) {
    await db.update(matches).set({ ...updates, updatedAt: new Date() }).where(eq(matches.id, match.id));
  }
}

export async function getFullMatchDetail(matchId: number) {
  await ensureAiLineups(matchId);

  const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!match) return null;

  const teamRows = await db
    .select({
      team: tournamentTeams,
      franchise: franchises,
    })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .where(eq(tournamentTeams.tournamentId, match.tournamentId));

  const homeTeam = teamRows.find((t) => t.team.id === match.homeTeamId) ?? null;
  const awayTeam = teamRows.find((t) => t.team.id === match.awayTeamId) ?? null;

  const lineups = await db.select().from(matchLineups).where(eq(matchLineups.matchId, match.id));
  const deliveries = await db
    .select()
    .from(matchDeliveries)
    .where(eq(matchDeliveries.matchId, match.id))
    .orderBy(desc(matchDeliveries.sequenceNumber))
    .limit(320);

  const stats = await db
    .select({ stat: playerMatchStats, player: players })
    .from(playerMatchStats)
    .innerJoin(players, eq(playerMatchStats.playerId, players.id))
    .where(eq(playerMatchStats.matchId, match.id));

  const homeSquad = match.homeTeamId ? await loadTeamSquad(match.tournamentId, match.homeTeamId) : [];
  const awaySquad = match.awayTeamId ? await loadTeamSquad(match.tournamentId, match.awayTeamId) : [];
  const [tournament] = await db
    .select({ impactPlayerEnabled: tournaments.impactPlayerEnabled, status: tournaments.status })
    .from(tournaments)
    .where(eq(tournaments.id, match.tournamentId))
    .limit(1);

  // Build real live Head-to-Head player matchup stats (today + entire tournament + style/phase edge)
  const headToHead: Array<{
    batterId: number;
    bowlerId: number;
    isStriker: boolean;
    phaseLabel: string;
    styleTag: string;
    batterEdgePct: number;
    verdict: string;
    insight: string;
    today: {
      runs: number; balls: number; fours: number; sixes: number; dots: number; wickets: number;
      sr: number; dotPct: number; avg: number | null; recentBalls: string[];
    };
    tournament: {
      runs: number; balls: number; fours: number; sixes: number; dots: number; wickets: number;
      sr: number; dotPct: number; avg: number | null; recentBalls: string[]; matchesFaced: number;
    };
    batterForm: {
      tournamentRuns: number; tournamentBalls: number; tournamentSr: number; tournamentMatches: number;
      careerRuns: number; careerSr: number;
    };
    bowlerForm: {
      tournamentWickets: number; tournamentBalls: number; tournamentEcon: number; tournamentMatches: number;
      careerWickets: number; careerEcon: number;
    };
  }> = [];

  if (match.liveState?.currentBowlerId) {
    const bowlerId = match.liveState.currentBowlerId;
    const activeBatters = [
      match.liveState.strikerId ? { id: match.liveState.strikerId, isStriker: true } : null,
      match.liveState.nonStrikerId ? { id: match.liveState.nonStrikerId, isStriker: false } : null,
    ].filter((x): x is { id: number; isStriker: boolean } => Boolean(x));

    if (activeBatters.length > 0) {
      const batterIds = activeBatters.map((b) => b.id);
      const h2hPlayerRows = await db
        .select()
        .from(players)
        .where(inArray(players.id, [...batterIds, bowlerId]));
      const pMap = new Map<number, typeof players.$inferSelect>();
      for (const p of h2hPlayerRows) pMap.set(p.id, p);
      const bowler = pMap.get(bowlerId);

      const tournamentMatchRows = await db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.tournamentId, match.tournamentId));
      const tMatchIds = tournamentMatchRows.map((m) => m.id);

      const tH2hRows =
        tMatchIds.length > 0
          ? await db
              .select({
                matchId: matchDeliveries.matchId,
                batterId: matchDeliveries.batterId,
                bowlerId: matchDeliveries.bowlerId,
                runsBatter: matchDeliveries.runsBatter,
                isLegal: matchDeliveries.isLegal,
                isWicket: matchDeliveries.isWicket,
                wicketType: matchDeliveries.wicketType,
                dismissedPlayerId: matchDeliveries.dismissedPlayerId,
                extraType: matchDeliveries.extraType,
                sequenceNumber: matchDeliveries.sequenceNumber,
              })
              .from(matchDeliveries)
              .where(
                and(
                  inArray(matchDeliveries.matchId, tMatchIds),
                  eq(matchDeliveries.bowlerId, bowlerId),
                  inArray(matchDeliveries.batterId, batterIds),
                ),
              )
              .orderBy(asc(matchDeliveries.sequenceNumber))
          : [];

      const formStats = await db
        .select({
          playerId: playerMatchStats.playerId,
          matchId: playerMatchStats.matchId,
          runsScored: playerMatchStats.runsScored,
          ballsFaced: playerMatchStats.ballsFaced,
          wickets: playerMatchStats.wickets,
          ballsBowled: playerMatchStats.ballsBowled,
          runsConceded: playerMatchStats.runsConceded,
        })
        .from(playerMatchStats)
        .where(
          and(
            eq(playerMatchStats.tournamentId, match.tournamentId),
            inArray(playerMatchStats.playerId, [...batterIds, bowlerId]),
          ),
        );

      const formatTag = (d: {
        isWicket: boolean;
        wicketType: string | null;
        extraType: string | null;
        runsBatter: number;
      }) => {
        if (d.isWicket && d.wicketType !== 'run out') return 'W';
        if (d.extraType === 'wide') return 'WD';
        if (d.extraType === 'no_ball') return d.runsBatter > 0 ? `${d.runsBatter}NB` : 'NB';
        if (d.runsBatter === 0) return '•';
        return String(d.runsBatter);
      };

      const buildSplit = (rows: typeof tH2hRows, batterId: number) => {
        let runs = 0;
        let balls = 0;
        let fours = 0;
        let sixes = 0;
        let dots = 0;
        let wickets = 0;
        for (const r of rows) {
          runs += r.runsBatter;
          if (r.isLegal || r.extraType === 'no_ball') balls += 1;
          if (r.runsBatter === 4) fours += 1;
          if (r.runsBatter === 6) sixes += 1;
          if (r.isLegal && r.runsBatter === 0 && !r.isWicket) dots += 1;
          if (r.isWicket && r.wicketType !== 'run out' && (!r.dismissedPlayerId || r.dismissedPlayerId === batterId)) {
            wickets += 1;
          }
        }
        const sr = balls > 0 ? Number(((runs / balls) * 100).toFixed(1)) : 0;
        const dotPct = balls > 0 ? Math.round((dots / balls) * 100) : 0;
        const avg = wickets > 0 ? Number((runs / wickets).toFixed(1)) : null;
        const recentBalls = rows.slice(-8).map(formatTag);
        return { runs, balls, fours, sixes, dots, wickets, sr, dotPct, avg, recentBalls };
      };

      const currentOver = Math.floor(match.liveState.legalBalls / 6);
      const isSuperOver = match.liveState.inningsNumber >= 3;
      const phaseLabel = isSuperOver
        ? 'Super Over'
        : currentOver < Math.max(2, Math.round(match.oversLimit * 0.3))
          ? 'Powerplay'
          : currentOver >= Math.max(4, match.oversLimit - Math.max(2, Math.round(match.oversLimit * 0.25)))
            ? 'Death Overs'
            : 'Middle Overs';

      const bowlFormRows = formStats.filter((f) => f.playerId === bowlerId);
      const bwMatches = new Set(bowlFormRows.map((r) => r.matchId)).size;
      const bwWkts = bowlFormRows.reduce((s, r) => s + r.wickets, 0);
      const bwBalls = bowlFormRows.reduce((s, r) => s + r.ballsBowled, 0);
      const bwRuns = bowlFormRows.reduce((s, r) => s + r.runsConceded, 0);
      const bwEcon = bwBalls > 0 ? Number((bwRuns / (bwBalls / 6)).toFixed(2)) : 0;

      for (const bInfo of activeBatters) {
        const batter = pMap.get(bInfo.id);
        const allForPair = tH2hRows.filter((r) => r.batterId === bInfo.id);
        const todayForPair = allForPair.filter((r) => r.matchId === match.id);
        const todaySplit = buildSplit(todayForPair, bInfo.id);
        const tournSplit = {
          ...buildSplit(allForPair, bInfo.id),
          matchesFaced: new Set(allForPair.map((r) => r.matchId)).size,
        };

        const batFormRows = formStats.filter((f) => f.playerId === bInfo.id);
        const btMatches = new Set(batFormRows.map((r) => r.matchId)).size;
        const btRuns = batFormRows.reduce((s, r) => s + r.runsScored, 0);
        const btBalls = batFormRows.reduce((s, r) => s + r.ballsFaced, 0);
        const btSr = btBalls > 0 ? Number(((btRuns / btBalls) * 100).toFixed(1)) : 0;

        // Tactical cricket style matchup (hand + pace/spin + pitch + phase + ratings + real H2H weight)
        const batHand = batter?.battingStyle?.toLowerCase().includes('left') ? 'LHB' : 'RHB';
        const bowlStyleRaw = bowler?.bowlingStyle && bowler.bowlingStyle !== 'None' ? bowler.bowlingStyle : 'Pace';
        const isSpin = isSpinBowler(bowlStyleRaw);
        const isLeftArm = bowlStyleRaw.toLowerCase().includes('left');
        const isLegSpin = bowlStyleRaw.toLowerCase().includes('leg') || bowlStyleRaw.toLowerCase().includes('wrist') || bowlStyleRaw.toLowerCase().includes('chinaman');
        const styleTag = `${bowlStyleRaw} vs ${batHand}`;

        let edge = 50 + ((batter?.battingRating ?? 70) - (bowler?.bowlingRating ?? 70)) * 0.55;
        if (match.pitchType === 'batting') edge += 6;
        if (match.pitchType === 'bowling' && !isSpin) edge -= 7;
        if (match.pitchType === 'spin' && isSpin) edge -= 9;
        if (phaseLabel === 'Death Overs') edge += (batter?.battingRating ?? 70) >= 82 ? 5 : -4;
        if (isSpin && !isLeftArm && !isLegSpin && batHand === 'LHB') edge -= 6; // Off-spin vs LHB
        if (isSpin && isLeftArm && batHand === 'RHB') edge -= 5; // SLA vs RHB
        if (isLegSpin && batHand === 'RHB') edge -= 4; // Leg-spin turning away from RHB
        if (!isSpin && isLeftArm && batHand === 'RHB') edge -= 4; // Left-arm pace angle into RHB

        if (tournSplit.balls >= 3) {
          if (tournSplit.wickets > 0) edge -= Math.min(18, tournSplit.wickets * 8);
          if (tournSplit.sr >= 155) edge += 10;
          else if (tournSplit.sr >= 130) edge += 4;
          else if (tournSplit.sr < 100) edge -= 7;
        }
        const batterEdgePct = Math.round(Math.max(15, Math.min(85, edge)));
        const verdict =
          batterEdgePct >= 66
            ? 'Strong Batter Edge'
            : batterEdgePct >= 56
              ? 'Slight Batter Edge'
              : batterEdgePct <= 34
                ? 'Strong Bowler Edge'
                : batterEdgePct <= 44
                  ? 'Slight Bowler Edge'
                  : 'Even Contest';

        let insight = '';
        if (tournSplit.wickets >= 2) {
          insight = `${bowler?.name ?? 'Bowler'} has dismissed ${batter?.name ?? 'batter'} ${tournSplit.wickets}× in ${tournSplit.balls} balls this tournament.`;
        } else if (tournSplit.wickets === 1 && tournSplit.balls <= 18) {
          insight = `Wicket threat: struck once in ${tournSplit.balls} balls (${tournSplit.dotPct}% dots).`;
        } else if (tournSplit.balls >= 6 && tournSplit.sr >= 150) {
          insight = `${batter?.name ?? 'Batter'} dominates this matchup at SR ${tournSplit.sr} (${tournSplit.fours}×4, ${tournSplit.sixes}×6).`;
        } else if (tournSplit.balls >= 4 && tournSplit.dotPct >= 50) {
          insight = `Squeeze active: ${tournSplit.dotPct}% dot balls in this tournament battle.`;
        } else if (match.pitchType === 'spin' && isSpin) {
          insight = `Spin-friendly surface gives ${bowler?.name ?? 'the spinner'} extra grip against ${batHand}.`;
        } else if (phaseLabel === 'Death Overs') {
          insight = `High-leverage ${phaseLabel} duel — boundaries vs yorker execution.`;
        } else {
          insight = `${styleTag} in the ${phaseLabel} · ${verdict.toLowerCase()}.`;
        }

        headToHead.push({
          batterId: bInfo.id,
          bowlerId,
          isStriker: bInfo.isStriker,
          phaseLabel,
          styleTag,
          batterEdgePct,
          verdict,
          insight,
          today: todaySplit,
          tournament: tournSplit,
          batterForm: {
            tournamentRuns: btRuns,
            tournamentBalls: btBalls,
            tournamentSr: btSr,
            tournamentMatches: btMatches,
            careerRuns: batter?.historicalRuns ?? 0,
            careerSr: batter?.historicalSr ?? 0,
          },
          bowlerForm: {
            tournamentWickets: bwWkts,
            tournamentBalls: bwBalls,
            tournamentEcon: bwEcon,
            tournamentMatches: bwMatches,
            careerWickets: bowler?.historicalWickets ?? 0,
            careerEcon: bowler?.historicalEcon ?? 0,
          },
        });
      }
    }
  }

  let playerOfMatch: {
    player: typeof players.$inferSelect;
    franchiseCode: string;
    franchiseColor: string;
    runsScored: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    wickets: number;
    ballsBowled: number;
    runsConceded: number;
  } | null = null;
  if (match.playerOfMatchId) {
    const statRow = stats.find((s) => s.player.id === match.playerOfMatchId);
    if (statRow) {
      const tm = teamRows.find((t) => t.team.id === statRow.stat.teamId);
      playerOfMatch = {
        player: statRow.player,
        franchiseCode: tm?.franchise.code ?? 'IPL',
        franchiseColor: tm?.franchise.primaryColor ?? '#0D6E4F',
        runsScored: statRow.stat.runsScored,
        ballsFaced: statRow.stat.ballsFaced,
        fours: statRow.stat.fours,
        sixes: statRow.stat.sixes,
        wickets: statRow.stat.wickets,
        ballsBowled: statRow.stat.ballsBowled,
        runsConceded: statRow.stat.runsConceded,
      };
    }
  }

  return {
    match,
    homeTeam,
    awayTeam,
    lineups,
    deliveries,
    stats,
    headToHead,
    homeSquad,
    awaySquad,
    playerOfMatch,
    impactPlayerEnabled: tournament?.impactPlayerEnabled ?? true,
    tournamentStatus: tournament?.status ?? 'league',
  };
}

export async function savePlayingXi(
  matchId: number,
  teamId: number,
  payload: {
    playingXiIds: number[];
    captainId: number;
    keeperId: number;
    impactPlayerId?: number | null;
    impactPoolIds?: number[];
  },
) {
  const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!match) throw new Error('Match not found.');
  if (match.status === 'completed' || match.status === 'in_progress') {
    throw new Error('Playing XI is locked once the match has started.');
  }
  const isHome = match.homeTeamId === teamId;
  const isAway = match.awayTeamId === teamId;
  if (!isHome && !isAway) throw new Error('This franchise is not part of this match.');

  if (payload.playingXiIds.length !== 11) {
    throw new Error('You must select exactly 11 players.');
  }
  if (new Set(payload.playingXiIds).size !== 11) {
    throw new Error('Duplicate players are not permitted in Playing XI.');
  }

  const squad = await loadTeamSquad(match.tournamentId, teamId);
  const squadMap = new Map(squad.map((p) => [p.id, p]));
  let overseasCount = 0;
  for (const pid of payload.playingXiIds) {
    const p = squadMap.get(pid);
    if (!p) throw new Error('All Playing XI members must belong to your franchise squad.');
    if (p.isOverseas) overseasCount++;
  }
  if (overseasCount > 4) {
    throw new Error(`Maximum 4 overseas players allowed in Playing XI (selected ${overseasCount}).`);
  }
  if (!payload.playingXiIds.includes(payload.captainId)) {
    throw new Error('Captain must be inside the Playing XI.');
  }
  if (!payload.playingXiIds.includes(payload.keeperId)) {
    throw new Error('Wicketkeeper must be inside the Playing XI.');
  }

  const rawImpactPool = Array.isArray(payload.impactPoolIds)
    ? Array.from(new Set(payload.impactPoolIds.filter((id) => Number.isInteger(id) && id > 0)))
    : payload.impactPlayerId
      ? [payload.impactPlayerId]
      : [];
  if (rawImpactPool.length > 5) {
    throw new Error('You can submit up to 5 Impact Player contenders.');
  }
  for (const ipId of rawImpactPool) {
    if (!squadMap.has(ipId)) {
      throw new Error('Every Impact Player contender must belong to your franchise squad.');
    }
    if (payload.playingXiIds.includes(ipId)) {
      throw new Error('Impact Player contenders must be bench players outside the Playing XI.');
    }
  }
  const primaryImpactId = rawImpactPool[0] ?? payload.impactPlayerId ?? null;
  if (primaryImpactId && (!squadMap.has(primaryImpactId) || payload.playingXiIds.includes(primaryImpactId))) {
    throw new Error('Impact Player must be a substitute outside the Playing XI.');
  }

  await db
    .insert(matchLineups)
    .values({
      matchId,
      teamId,
      playingXiIds: payload.playingXiIds,
      captainId: payload.captainId,
      keeperId: payload.keeperId,
      impactPlayerId: primaryImpactId,
      impactPoolIds: rawImpactPool,
    })
    .onConflictDoUpdate({
      target: [matchLineups.matchId, matchLineups.teamId],
      set: {
        playingXiIds: payload.playingXiIds,
        captainId: payload.captainId,
        keeperId: payload.keeperId,
        impactPlayerId: primaryImpactId,
        impactPoolIds: rawImpactPool,
        confirmedAt: new Date(),
      },
    });

  await db
    .update(matches)
    .set({
      ...(isHome ? { homeXiConfirmed: true } : { awayXiConfirmed: true }),
      status: match.status === 'scheduled' ? 'lobby' : match.status,
      updatedAt: new Date(),
    })
    .where(eq(matches.id, matchId));

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
}

export async function setMatchReady(matchId: number, teamId: number, ready: boolean) {
  await ensureAiLineups(matchId);

  const tossTriggered = await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match) throw new Error('Match not found.');
    if (match.status === 'in_progress' || match.status === 'completed') return false;
    if (match.status === 'toss') {
      throw new Error('Toss is already underway.');
    }

    const isHome = match.homeTeamId === teamId;
    const isAway = match.awayTeamId === teamId;
    if (!isHome && !isAway) throw new Error('Franchise not in match.');

    if (ready) {
      if (isHome && !match.homeXiConfirmed) throw new Error('Confirm your Playing XI before pressing Ready.');
      if (isAway && !match.awayXiConfirmed) throw new Error('Confirm your Playing XI before pressing Ready.');
    }

    const nextHomeReady = isHome ? ready : match.homeReady;
    const nextAwayReady = isAway ? ready : match.awayReady;
    const bothReady = nextHomeReady && nextAwayReady && match.homeXiConfirmed && match.awayXiConfirmed;

    if (bothReady && match.status !== 'toss') {
      // Fair server-side toss using match RNG seed
      const seedUint = hashSeedToUint32(`${match.rngSeed}:toss`);
      const { value } = nextRand(seedUint);
      const tossWinnerTeamId = value < 0.5 ? match.homeTeamId! : match.awayTeamId!;

      await tx
        .update(matches)
        .set({
          homeReady: nextHomeReady,
          awayReady: nextAwayReady,
          status: 'toss',
          tossWinnerTeamId,
          updatedAt: new Date(),
        })
        .where(eq(matches.id, matchId));
      return true;
    }

    await tx
      .update(matches)
      .set({
        homeReady: nextHomeReady,
        awayReady: nextAwayReady,
        status: match.status === 'scheduled' ? 'lobby' : match.status,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, matchId));
    return false;
  });

  if (tossTriggered) {
    // If AI won the toss, AI decides immediately
    const [m] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
    if (m?.tournamentId) {
      broadcastRoom(`tournament:${m.tournamentId}`, 'tournament_update', {
        tournamentId: m.tournamentId,
        reason: 'match_started',
      });
    }
    if (m?.tossWinnerTeamId) {
      const [winnerTeam] = await db
        .select()
        .from(tournamentTeams)
        .where(eq(tournamentTeams.id, m.tossWinnerTeamId))
        .limit(1);
      if (winnerTeam && (winnerTeam.isAi || winnerTeam.aiTakeoverActive)) {
        const decision = chooseAiTossDecision(m.pitchType, m.dewFactor);
        await submitTossDecision(matchId, winnerTeam.id, decision);
      }
    }
  }

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
  return { tossTriggered };
}

export async function submitTossDecision(matchId: number, teamId: number, decision: 'bat' | 'bowl') {
  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match) throw new Error('Match not found.');
    if (match.status !== 'toss') throw new Error('Match is not awaiting a toss decision.');
    if (match.tossWinnerTeamId !== teamId) throw new Error('Only the toss winner can choose to bat or bowl.');

    const otherTeamId = match.homeTeamId === teamId ? match.awayTeamId! : match.homeTeamId!;
    const battingTeamId = decision === 'bat' ? teamId : otherTeamId;
    const bowlingTeamId = decision === 'bat' ? otherTeamId : teamId;

    const lineups = await tx.select().from(matchLineups).where(eq(matchLineups.matchId, matchId));
    const batLineup = lineups.find((l) => l.teamId === battingTeamId);
    const bowlLineup = lineups.find((l) => l.teamId === bowlingTeamId);
    if (!batLineup || !bowlLineup) throw new Error('Both lineups must be confirmed.');

    const bowlSquad = await tx
      .select({ p: players })
      .from(players)
      .where(eq(players.id, bowlLineup.playingXiIds[0])); // loaded properly below
    void bowlSquad;

    const allP = await tx.select().from(players);
    const pMap = new Map(allP.map((p) => [p.id, p]));
    const bowlXi = bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean);

    const [battingTeam] = await tx
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.id, battingTeamId))
      .limit(1);
    const [bowlingTeam] = await tx
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.id, bowlingTeamId))
      .limit(1);

    const isBatAi = battingTeam ? battingTeam.isAi || battingTeam.aiTakeoverActive : true;
    const isBowlAi = bowlingTeam ? bowlingTeam.isAi || bowlingTeam.aiTakeoverActive : true;
    const openingBowlerId = isBowlAi
      ? chooseAiNextBowler(bowlXi, {}, null, match.oversLimit, match.pitchType, 0, false)
      : null;

    const rngState = hashSeedToUint32(`${match.rngSeed}:play`);
    const initialState = createInitialInningsState({
      inningsNumber: 1,
      battingTeamId,
      bowlingTeamId,
      battingOrder: batLineup.playingXiIds,
      bowlerId: openingBowlerId,
      target: null,
      rngState,
    });

    const aiField = chooseAiFieldSetting({
      currentOver: 0,
      oversLimit: match.oversLimit,
      wickets: 0,
      target: null,
      runs: 0,
      legalBalls: 0,
      pitchType: match.pitchType,
    });
    initialState.fieldSetting = aiField.setting;
    initialState.fieldPlacement = aiField.placement;

    if (!isBatAi) {
      initialState.strikerId = null;
      initialState.nonStrikerId = null;
      initialState.usedBatterIds = [];
      initialState.battingStats = {};
      initialState.pendingDecision = {
        type: 'openers',
        teamId: battingTeamId,
        eligiblePlayerIds: batLineup.playingXiIds,
        deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
        reason: 'Select your two opening batters (Striker and Non-Striker).',
      };
      initialState.lastEventText = `Toss won — chose to ${decision}. Waiting for opening batters.`;
    } else if (!isBowlAi) {
      initialState.pendingDecision = {
        type: 'bowler',
        teamId: bowlingTeamId,
        eligiblePlayerIds: bowlLineup.playingXiIds,
        deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
        reason: 'Select your opening bowler to begin the innings.',
      };
      initialState.lastEventText = `Toss won — chose to ${decision}. Waiting for opening bowler.`;
    } else {
      const bName = pMap.get(openingBowlerId!)?.name ?? 'Opening bowler';
      initialState.lastEventText = `Toss won — chose to ${decision}. ${bName} takes the new ball.`;
    }

    await tx
      .update(matches)
      .set({
        tossDecision: decision,
        status: 'in_progress',
        liveState: initialState,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, matchId));
  });

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
}

export async function selectOpeners(matchId: number, teamId: number, strikerId: number, nonStrikerId: number) {
  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match || !match.liveState) throw new Error('Match not active.');
    const state: MatchLiveState = structuredClone(match.liveState);
    if (!state.pendingDecision || state.pendingDecision.type !== 'openers') {
      throw new Error('Openers selection is not currently pending.');
    }
    if (state.pendingDecision.teamId !== teamId) {
      throw new Error('Only the batting franchise can select opening batters.');
    }
    if (strikerId === nonStrikerId) {
      throw new Error('Striker and Non-Striker must be two different players.');
    }

    const lineups = await tx.select().from(matchLineups).where(eq(matchLineups.matchId, matchId));
    const batLineup = lineups.find((l) => l.teamId === teamId);
    const bowlLineup = lineups.find((l) => l.teamId === state.bowlingTeamId);
    if (!batLineup || !bowlLineup) throw new Error('Lineups not found.');
    if (!batLineup.playingXiIds.includes(strikerId) || !batLineup.playingXiIds.includes(nonStrikerId)) {
      throw new Error('Both openers must be inside your Playing XI.');
    }

    state.strikerId = strikerId;
    state.nonStrikerId = nonStrikerId;
    state.usedBatterIds = [strikerId, nonStrikerId];
    state.battingStats = {
      [String(strikerId)]: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: 1 },
      [String(nonStrikerId)]: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: 2 },
    };
    state.pendingDecision = null;

    const allP = await tx.select().from(players);
    const pMap = new Map(allP.map((p) => [p.id, p]));
    const stName = pMap.get(strikerId)?.name ?? 'Striker';
    const nsName = pMap.get(nonStrikerId)?.name ?? 'Non-Striker';

    if (state.currentBowlerId === null) {
      const [bowlTeam] = await tx
        .select()
        .from(tournamentTeams)
        .where(eq(tournamentTeams.id, state.bowlingTeamId))
        .limit(1);
      const isBowlAi = bowlTeam
        ? bowlTeam.isAi || bowlTeam.aiTakeoverActive || Boolean(state.autoSimTeams?.[String(bowlTeam.id)])
        : true;
      if (isBowlAi) {
        const bowlId = chooseAiNextBowler(
          bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
          {},
          null,
          state.inningsNumber >= 3 ? 1 : match.oversLimit,
          match.pitchType,
          0,
          state.inningsNumber >= 3,
        );
        state.currentBowlerId = bowlId;
        ensureBowlerStatEntry(state, bowlId);
        state.lastEventText = `${stName} and ${nsName} open the innings against ${pMap.get(bowlId)?.name ?? 'bowler'}.`;
      } else {
        state.pendingDecision = {
          type: 'bowler',
          teamId: state.bowlingTeamId,
          eligiblePlayerIds: bowlLineup.playingXiIds,
          deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
          reason: 'Select your opening bowler to begin the innings.',
        };
        state.lastEventText = `${stName} and ${nsName} are ready at the crease. Waiting for opening bowler.`;
      }
    } else {
      state.lastEventText = `${stName} and ${nsName} walk out to open the innings.`;
    }

    await tx.update(matches).set({ liveState: state, updatedAt: new Date() }).where(eq(matches.id, matchId));
  });

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
}

export async function toggleAutoSimDecisions(matchId: number, teamId: number, enabled: boolean) {
  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match || !match.liveState) throw new Error('Match is not currently in progress.');
    if (match.homeTeamId !== teamId && match.awayTeamId !== teamId) {
      throw new Error('Franchise is not part of this match.');
    }

    const state: MatchLiveState = structuredClone(match.liveState);
    state.autoSimTeams = { ...(state.autoSimTeams ?? {}), [String(teamId)]: enabled };

    if (enabled && state.pendingDecision?.teamId === teamId) {
      const lineups = await tx.select().from(matchLineups).where(eq(matchLineups.matchId, matchId));
      const allP = await tx.select().from(players);
      const pMap = new Map(allP.map((p) => [p.id, p]));
      const batLineup = lineups.find((l) => l.teamId === state.battingTeamId);
      const bowlLineup = lineups.find((l) => l.teamId === state.bowlingTeamId);

      if (state.pendingDecision.type === 'openers' && batLineup) {
        const [op1, op2] = chooseAiOpeners(batLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean));
        state.strikerId = op1;
        state.nonStrikerId = op2;
        state.usedBatterIds = [op1, op2];
        state.battingStats = {
          [String(op1)]: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: 1 },
          [String(op2)]: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: 2 },
        };
        state.pendingDecision = null;
        if (state.currentBowlerId === null && bowlLineup) {
          const [bowlTeam] = await tx.select().from(tournamentTeams).where(eq(tournamentTeams.id, state.bowlingTeamId)).limit(1);
          const bowlAuto = bowlTeam ? bowlTeam.isAi || bowlTeam.aiTakeoverActive || Boolean(state.autoSimTeams?.[String(bowlTeam.id)]) : true;
          if (bowlAuto) {
            const bid = chooseAiNextBowler(
              bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
              {},
              null,
              state.inningsNumber >= 3 ? 1 : match.oversLimit,
              match.pitchType,
              0,
              state.inningsNumber >= 3,
            );
            state.currentBowlerId = bid;
            ensureBowlerStatEntry(state, bid);
          } else {
            state.pendingDecision = {
              type: 'bowler',
              teamId: state.bowlingTeamId,
              eligiblePlayerIds: bowlLineup.playingXiIds,
              deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
              reason: 'Select your opening bowler to begin the innings.',
            };
          }
        }
      } else if (state.pendingDecision.type === 'batter' && batLineup) {
        const eligibleIds = batLineup.playingXiIds.filter((id) => !state.usedBatterIds.includes(id));
        if (eligibleIds.length > 0) {
          const nextId = chooseAiNextBatter(
            eligibleIds.map((id) => pMap.get(id)!).filter(Boolean),
            match.oversLimit - state.legalBalls / 6,
          );
          if (state.strikerId === null) state.strikerId = nextId;
          else state.nonStrikerId = nextId;
          state.usedBatterIds.push(nextId);
          state.battingStats[String(nextId)] = {
            runs: 0,
            balls: 0,
            fours: 0,
            sixes: 0,
            out: false,
            dismissal: 'not out',
            position: state.usedBatterIds.length,
          };
        }
        state.pendingDecision = null;
      } else if (state.pendingDecision.type === 'bowler' && bowlLineup) {
        const isSO = state.inningsNumber >= 3;
        const chosenId = chooseAiNextBowler(
          bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
          state.bowlerBallsMap,
          state.lastBowlerId,
          match.oversLimit,
          match.pitchType,
          Math.floor(state.legalBalls / 6),
          isSO,
        );
        state.currentBowlerId = chosenId;
        ensureBowlerStatEntry(state, chosenId);
        const aiField = chooseAiFieldSetting({
          currentOver: Math.floor(state.legalBalls / 6),
          oversLimit: match.oversLimit,
          wickets: state.wickets,
          target: state.target,
          runs: state.runs,
          legalBalls: state.legalBalls,
          pitchType: match.pitchType,
          isSuperOver: isSO,
        });
        state.fieldSetting = aiField.setting;
        state.fieldPlacement = aiField.placement;
        state.pendingDecision = null;
      }
    }

    await tx.update(matches).set({ liveState: state, updatedAt: new Date() }).where(eq(matches.id, matchId));
  });

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
}

export async function useImpactPlayer(matchId: number, teamId: number, playerOutId: number, playerInId: number) {
  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match || match.status !== 'in_progress' || !match.liveState) {
      throw new Error('Impact Player can only be used during a live match.');
    }
    if (playerOutId === playerInId) {
      throw new Error('Please choose two different players for Impact Player substitution.');
    }
    const [t] = await tx
      .select({ impactPlayerEnabled: tournaments.impactPlayerEnabled })
      .from(tournaments)
      .where(eq(tournaments.id, match.tournamentId))
      .limit(1);
    if (!t?.impactPlayerEnabled) {
      throw new Error('Impact Player rule is disabled for this tournament.');
    }

    const state: MatchLiveState = structuredClone(match.liveState);
    if (state.impactUsedByTeam?.[String(teamId)]) {
      throw new Error('Your franchise has already used its Impact Player in this match.');
    }

    const [lineup] = await tx
      .select()
      .from(matchLineups)
      .where(and(eq(matchLineups.matchId, matchId), eq(matchLineups.teamId, teamId)))
      .limit(1);
    if (!lineup) throw new Error('Lineup not found.');

    if (!lineup.playingXiIds.includes(playerOutId)) {
      throw new Error('Player to replace must be in your Playing XI.');
    }
    if (lineup.playingXiIds.includes(playerInId)) {
      throw new Error('Incoming Impact Player is already in your Playing XI.');
    }

    // Load full squad for this team so overseas/role checks & bench fallback work accurately
    const squadRows = await tx
      .select({ player: players })
      .from(tournamentSquadPlayers)
      .innerJoin(players, eq(tournamentSquadPlayers.playerId, players.id))
      .where(
        and(
          eq(tournamentSquadPlayers.tournamentId, match.tournamentId),
          eq(tournamentSquadPlayers.teamId, teamId),
        ),
      );
    const squadMap = new Map(squadRows.map((r) => [r.player.id, r.player]));
    const playerIn = squadMap.get(playerInId);
    const playerOut = squadMap.get(playerOutId);
    if (!playerIn || !playerOut) {
      throw new Error('Both players must belong to your franchise squad.');
    }

    // Nominated pool takes priority; fall back to any bench squad player if no pool was nominated
    const pool = lineup.impactPoolIds?.length
      ? lineup.impactPoolIds
      : lineup.impactPlayerId
        ? [lineup.impactPlayerId]
        : [];
    if (pool.length > 0 && !pool.includes(playerInId)) {
      throw new Error('Selected player is not in your submitted Impact Player contenders.');
    }

    // Real IPL rule: Max 4 overseas players allowed in the Playing XI after substitution
    const overseasAfterSwap = lineup.playingXiIds
      .map((id) => (id === playerOutId ? playerInId : id))
      .filter((id) => squadMap.get(id)?.isOverseas).length;
    if (overseasAfterSwap > 4) {
      throw new Error(
        `Cannot bring in overseas player ${playerIn.name} for domestic player ${playerOut.name} (would exceed 4 overseas players in XI). Replace an overseas player instead.`,
      );
    }

    // Protect match scorecard & state integrity
    if (state.dismissedIds.includes(playerOutId)) {
      throw new Error('Cannot replace a batter who has already been dismissed.');
    }
    if (state.strikerId === playerOutId || state.nonStrikerId === playerOutId) {
      throw new Error('Cannot replace a batter who is currently batting at the crease.');
    }
    const outBatStat = state.battingStats[String(playerOutId)];
    if (outBatStat && outBatStat.balls > 0) {
      throw new Error('Cannot replace a batter who has already faced a delivery in this match.');
    }
    if (state.currentBowlerId === playerOutId && state.currentOverBalls.length > 0) {
      throw new Error('Cannot replace a bowler in the middle of an over. Wait until the over finishes.');
    }

    const nextXi = lineup.playingXiIds.map((id) => (id === playerOutId ? playerInId : id));
    const nextCaptainId = lineup.captainId === playerOutId ? playerInId : lineup.captainId;
    const nextKeeperId =
      lineup.keeperId === playerOutId
        ? (playerIn.role === 'wicketkeeper'
            ? playerInId
            : nextXi.find((id) => squadMap.get(id)?.role === 'wicketkeeper') ?? playerInId)
        : lineup.keeperId;

    await tx
      .update(matchLineups)
      .set({
        playingXiIds: nextXi,
        captainId: nextCaptainId,
        keeperId: nextKeeperId,
        impactPlayerId: playerInId,
      })
      .where(eq(matchLineups.id, lineup.id));

    state.impactUsedByTeam = { ...(state.impactUsedByTeam ?? {}), [String(teamId)]: playerInId };
    state.impactOutByTeam = { ...(state.impactOutByTeam ?? {}), [String(teamId)]: playerOutId };

    // Keep batting order in sync
    if (state.battingOrderByTeam?.[String(teamId)]) {
      state.battingOrderByTeam[String(teamId)] = state.battingOrderByTeam[String(teamId)].map((id) =>
        id === playerOutId ? playerInId : id,
      );
    }

    // Replace in current bowler slot only if before over starts
    if (state.currentBowlerId === playerOutId && state.currentOverBalls.length === 0) {
      state.currentBowlerId = playerInId;
      ensureBowlerStatEntry(state, playerInId);
    }

    // Replace in any pending batter/bowler decision eligible list
    if (state.pendingDecision?.teamId === teamId && Array.isArray(state.pendingDecision.eligiblePlayerIds)) {
      state.pendingDecision.eligiblePlayerIds = state.pendingDecision.eligiblePlayerIds.map((id) =>
        id === playerOutId ? playerInId : id,
      );
    }

    const roleLabel =
      playerIn.role === 'all_rounder'
        ? 'All-Rounder'
        : playerIn.role === 'wicketkeeper'
          ? 'WK'
          : playerIn.role === 'bowler'
            ? 'Bowler'
            : 'Batter';
    state.lastEventText = `IMPACT SUB (${roleLabel}): ${playerIn.name} replaces ${playerOut.name}!`;

    await tx.update(matches).set({ liveState: state, updatedAt: new Date() }).where(eq(matches.id, matchId));
  });

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
}

export async function selectNextBatter(matchId: number, teamId: number, playerId: number) {
  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match || !match.liveState) throw new Error('Match not active.');
    const state: MatchLiveState = structuredClone(match.liveState);
    if (!state.pendingDecision || state.pendingDecision.type !== 'batter') {
      throw new Error('No batter selection is currently pending.');
    }
    if (state.pendingDecision.teamId !== teamId) {
      throw new Error('Only the batting franchise can select the next batter.');
    }

    const lineup = (
      await tx
        .select()
        .from(matchLineups)
        .where(and(eq(matchLineups.matchId, matchId), eq(matchLineups.teamId, teamId)))
        .limit(1)
    )[0];
    if (!lineup || !lineup.playingXiIds.includes(playerId)) {
      throw new Error('Selected batter is not in your Playing XI.');
    }
    if (state.usedBatterIds.includes(playerId)) {
      throw new Error('That batter has already batted in this innings.');
    }

    if (state.strikerId === null) state.strikerId = playerId;
    else if (state.nonStrikerId === null) state.nonStrikerId = playerId;

    state.usedBatterIds.push(playerId);
    const pos = state.usedBatterIds.length;
    state.battingStats[String(playerId)] = {
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      dismissal: 'not out',
      position: pos,
    };

    const [p] = await tx.select().from(players).where(eq(players.id, playerId)).limit(1);
    state.pendingDecision = null;
    state.lastEventText = `${p?.name ?? 'New batter'} walks to the crease.`;

    // If over ALSO finished on that wicket delivery, now ask for next bowler!
    const isSuperOver = state.inningsNumber >= 3;
    if (!isSuperOver && state.legalBalls > 0 && state.legalBalls % 6 === 0 && state.legalBalls < match.oversLimit * 6) {
      const [bowlTeam] = await tx
        .select()
        .from(tournamentTeams)
        .where(eq(tournamentTeams.id, state.bowlingTeamId))
        .limit(1);
      const bowlLineup = (
        await tx
          .select()
          .from(matchLineups)
          .where(and(eq(matchLineups.matchId, matchId), eq(matchLineups.teamId, state.bowlingTeamId)))
          .limit(1)
      )[0];
      if (bowlLineup && bowlTeam) {
        const limitBalls = maxOversPerBowler(match.oversLimit, false) * 6;
        let eligible = bowlLineup.playingXiIds.filter(
          (id) => (state.bowlerBallsMap[String(id)] ?? 0) < limitBalls && id !== state.lastBowlerId,
        );
        if (eligible.length === 0) {
          eligible = bowlLineup.playingXiIds.filter((id) => id !== state.lastBowlerId);
        }
        if (eligible.length === 0) {
          eligible = [...bowlLineup.playingXiIds];
        }
        const isBowlAuto =
          bowlTeam.isAi ||
          bowlTeam.aiTakeoverActive ||
          Boolean(state.autoSimTeams?.[String(bowlTeam.id)]);
        if (isBowlAuto) {
          const allP = await tx.select().from(players);
          const pMap = new Map(allP.map((x) => [x.id, x]));
          const nextOverNum = Math.floor(state.legalBalls / 6);
          state.currentBowlerId = chooseAiNextBowler(
            bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
            state.bowlerBallsMap,
            state.lastBowlerId,
            match.oversLimit,
            match.pitchType,
            nextOverNum,
            false,
          );
          state.currentOverBalls = [];
          ensureBowlerStatEntry(state, state.currentBowlerId);
          const aiField = chooseAiFieldSetting({
            currentOver: nextOverNum,
            oversLimit: match.oversLimit,
            wickets: state.wickets,
            target: state.target,
            runs: state.runs,
            legalBalls: state.legalBalls,
            pitchType: match.pitchType,
            isSuperOver: false,
          });
          state.fieldSetting = aiField.setting;
          state.fieldPlacement = aiField.placement;
        } else {
          state.currentBowlerId = null;
          state.pendingDecision = {
            type: 'bowler',
            teamId: state.bowlingTeamId,
            eligiblePlayerIds: eligible,
            deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
            reason: `End of over ${Math.floor(state.legalBalls / 6)}. Select the next bowler.`,
          };
        }
      }
    }

    await tx
      .update(matches)
      .set({ liveState: state, updatedAt: new Date() })
      .where(eq(matches.id, matchId));
  });

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
}

export async function selectNextBowler(matchId: number, teamId: number, playerId: number) {
  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match || !match.liveState) throw new Error('Match not active.');
    const state: MatchLiveState = structuredClone(match.liveState);
    if (!state.pendingDecision || state.pendingDecision.type !== 'bowler') {
      throw new Error('No bowler selection is currently pending.');
    }
    if (state.pendingDecision.teamId !== teamId) {
      throw new Error('Only the bowling franchise can select the next bowler.');
    }

    const lineup = (
      await tx
        .select()
        .from(matchLineups)
        .where(and(eq(matchLineups.matchId, matchId), eq(matchLineups.teamId, teamId)))
        .limit(1)
    )[0];
    if (!lineup || !lineup.playingXiIds.includes(playerId)) {
      throw new Error('Bowler must be in your Playing XI.');
    }

    const isSuperOver = state.inningsNumber >= 3;
    const effectiveLimit = isSuperOver ? 1 : match.oversLimit;
    const limitBalls = maxOversPerBowler(effectiveLimit, isSuperOver) * 6;
    const bowled = state.bowlerBallsMap[String(playerId)] ?? 0;
    const anyUnderLimit = lineup.playingXiIds.some(
      (id) => (state.bowlerBallsMap[String(id)] ?? 0) < limitBalls && id !== state.lastBowlerId,
    );
    if (anyUnderLimit && bowled >= limitBalls) {
      throw new Error('This bowler has reached their maximum overs limit.');
    }
    if (!isSuperOver && state.lastBowlerId === playerId && lineup.playingXiIds.length > 1) {
      throw new Error('A bowler cannot bowl two consecutive overs.');
    }

    state.currentBowlerId = playerId;
    if (state.legalBalls > 0 && state.legalBalls % 6 === 0) {
      state.currentOverBalls = [];
    }
    if (state.fieldPlacement) {
      state.fieldPlacement = enforceFieldRules(
        state.fieldPlacement,
        Math.floor(state.legalBalls / 6),
        effectiveLimit,
        isSuperOver,
      );
      state.fieldSetting = state.fieldPlacement.preset;
    }
    ensureBowlerStatEntry(state, playerId);
    state.pendingDecision = null;
    const [p] = await tx.select().from(players).where(eq(players.id, playerId)).limit(1);
    state.lastEventText = `${p?.name ?? 'Bowler'} comes into the attack for over ${Math.floor(state.legalBalls / 6) + 1}.`;

    await tx
      .update(matches)
      .set({ liveState: state, updatedAt: new Date() })
      .where(eq(matches.id, matchId));
  });

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
}

export async function autoPickNextBowler(matchId: number, teamId: number): Promise<number> {
  let chosenId = 0;
  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match || !match.liveState) throw new Error('Match not active.');
    const state: MatchLiveState = structuredClone(match.liveState);
    if (!state.pendingDecision || state.pendingDecision.type !== 'bowler') {
      throw new Error('No bowler selection is currently pending.');
    }
    if (state.pendingDecision.teamId !== teamId) {
      throw new Error('Only the bowling franchise can select the next bowler.');
    }
    const lineup = (
      await tx
        .select()
        .from(matchLineups)
        .where(and(eq(matchLineups.matchId, matchId), eq(matchLineups.teamId, teamId)))
        .limit(1)
    )[0];
    if (!lineup) throw new Error('Lineup not found.');

    const allP = await tx.select().from(players);
    const pMap = new Map(allP.map((x) => [x.id, x]));
    const isSuperOver = state.inningsNumber >= 3;
    const effectiveLimit = isSuperOver ? 1 : match.oversLimit;
    chosenId = chooseAiNextBowler(
      lineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
      state.bowlerBallsMap,
      state.lastBowlerId,
      effectiveLimit,
      match.pitchType,
      Math.floor(state.legalBalls / 6),
      isSuperOver,
    );
    state.currentBowlerId = chosenId;
    if (state.legalBalls > 0 && state.legalBalls % 6 === 0) {
      state.currentOverBalls = [];
    }
    if (state.fieldPlacement) {
      state.fieldPlacement = enforceFieldRules(
        state.fieldPlacement,
        Math.floor(state.legalBalls / 6),
        effectiveLimit,
        isSuperOver,
      );
      state.fieldSetting = state.fieldPlacement.preset;
    }
    ensureBowlerStatEntry(state, chosenId);
    state.pendingDecision = null;
    const p = pMap.get(chosenId);
    state.lastEventText = `${p?.name ?? 'Bowler'} comes into the attack for over ${Math.floor(state.legalBalls / 6) + 1}.`;

    await tx
      .update(matches)
      .set({ liveState: state, updatedAt: new Date() })
      .where(eq(matches.id, matchId));
  });

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
  return chosenId;
}

export async function updateFieldSetting(
  matchId: number,
  teamId: number,
  payload: { fieldSetting?: FieldPreset; fieldPlacement?: FieldPlacement },
) {
  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match || !match.liveState) throw new Error('Match not active.');
    if (match.liveState.bowlingTeamId !== teamId) {
      throw new Error('Only the bowling franchise can set the field.');
    }
    const state = structuredClone(match.liveState);
    const currentOver = Math.floor(state.legalBalls / 6);
    const isSO = state.inningsNumber >= 3;

    if (payload.fieldPlacement) {
      const check = validateFieldPlacement(payload.fieldPlacement, currentOver, match.oversLimit, isSO);
      if (!check.valid) throw new Error(check.error ?? 'Illegal field placement.');
      state.fieldPlacement = {
        preset: inferPresetFromSlots(payload.fieldPlacement.slots),
        slots: payload.fieldPlacement.slots,
      };
      state.fieldSetting = state.fieldPlacement.preset;
    } else if (payload.fieldSetting) {
      state.fieldSetting = payload.fieldSetting;
      state.fieldPlacement = buildFieldPreset(payload.fieldSetting, currentOver, match.oversLimit, isSO);
    }

    await tx.update(matches).set({ liveState: state, updatedAt: new Date() }).where(eq(matches.id, matchId));
  });
  broadcastRoom(`match:${matchId}`, 'match_update', { matchId });
}

function ensureBowlerStatEntry(state: MatchLiveState, bowlerId: number) {
  const key = String(bowlerId);
  if (!state.bowlingStats[key]) {
    state.bowlingStats[key] = {
      balls: 0,
      runs: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
      maidens: 0,
      overRunsStart: 0,
    };
  }
  state.bowlingStats[key].overRunsStart = state.bowlingStats[key].runs;
}

export async function stepOneDelivery(
  matchId: number,
  options: {
    allowAiResolvePending?: boolean;
    allowAiResolveEndOfOver?: boolean;
    suppressBroadcast?: boolean;
    skipAutoSim?: boolean;
  } = {},
): Promise<{ status: 'bowled' | 'paused' | 'innings_complete' | 'match_complete'; commentary?: string }> {
  let resultStatus: 'bowled' | 'paused' | 'innings_complete' | 'match_complete' = 'bowled';
  let commentaryText = '';
  let tournamentIdForPlayoffs: number | null = null;

  await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!match || match.status !== 'in_progress' || !match.liveState) {
      resultStatus = match?.status === 'completed' ? 'match_complete' : 'paused';
      return;
    }

    const state: MatchLiveState = structuredClone(match.liveState);
    const allPlayers = await tx.select().from(players);
    const pMap = new Map(allPlayers.map((p) => [p.id, p]));
    const teams = await tx
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.tournamentId, match.tournamentId));
    const batTeam = teams.find((t) => t.id === state.battingTeamId)!;
    const bowlTeam = teams.find((t) => t.id === state.bowlingTeamId)!;
    const lineups = await tx.select().from(matchLineups).where(eq(matchLineups.matchId, matchId));
    const batLineup = lineups.find((l) => l.teamId === state.battingTeamId)!;
    const bowlLineup = lineups.find((l) => l.teamId === state.bowlingTeamId)!;

    // Respect pending mandatory human decisions (respects per-team autoSimTeams toggle too!)
    if (state.pendingDecision) {
      const pendingTeam = teams.find((t) => t.id === state.pendingDecision!.teamId);
      const isAiTurn = pendingTeam
        ? pendingTeam.isAi ||
          pendingTeam.aiTakeoverActive ||
          Boolean(state.autoSimTeams?.[String(pendingTeam.id)])
        : true;
      if (!isAiTurn && !options.allowAiResolvePending) {
        resultStatus = 'paused';
        return;
      }

      if (state.pendingDecision.type === 'openers') {
        const [op1, op2] = chooseAiOpeners(batLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean));
        state.strikerId = op1;
        state.nonStrikerId = op2;
        state.usedBatterIds = [op1, op2];
        state.battingStats = {
          [String(op1)]: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: 1 },
          [String(op2)]: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: 2 },
        };
        state.pendingDecision = null;
        if (state.currentBowlerId === null) {
          const isSO = state.inningsNumber >= 3;
          const bowlAuto =
            bowlTeam.isAi ||
            bowlTeam.aiTakeoverActive ||
            Boolean(state.autoSimTeams?.[String(bowlTeam.id)]) ||
            Boolean(options.allowAiResolvePending);
          if (bowlAuto) {
            const bid = chooseAiNextBowler(
              bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
              {},
              null,
              match.oversLimit,
              match.pitchType,
              0,
              isSO,
            );
            state.currentBowlerId = bid;
            ensureBowlerStatEntry(state, bid);
          } else {
            state.pendingDecision = {
              type: 'bowler',
              teamId: bowlTeam.id,
              eligiblePlayerIds: bowlLineup.playingXiIds,
              deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
              reason: 'Select your opening bowler to begin the innings.',
            };
            resultStatus = 'paused';
            await tx.update(matches).set({ liveState: state, updatedAt: new Date() }).where(eq(matches.id, matchId));
            return;
          }
        }
      } else if (state.pendingDecision.type === 'batter') {
        const eligibleIds = batLineup.playingXiIds.filter((id) => !state.usedBatterIds.includes(id));
        const chosenId = chooseAiNextBatter(
          eligibleIds.map((id) => pMap.get(id)!).filter(Boolean),
          match.oversLimit - state.legalBalls / 6,
        );
        if (state.strikerId === null) state.strikerId = chosenId;
        else state.nonStrikerId = chosenId;
        state.usedBatterIds.push(chosenId);
        state.battingStats[String(chosenId)] = {
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          out: false,
          dismissal: 'not out',
          position: state.usedBatterIds.length,
        };
        state.pendingDecision = null;
      } else if (state.pendingDecision.type === 'bowler') {
        const isSO = state.inningsNumber >= 3;
        const chosenId = chooseAiNextBowler(
          bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
          state.bowlerBallsMap,
          state.lastBowlerId,
          match.oversLimit,
          match.pitchType,
          Math.floor(state.legalBalls / 6),
          isSO,
        );
        state.currentBowlerId = chosenId;
        ensureBowlerStatEntry(state, chosenId);
        state.pendingDecision = null;
      }
    }

    // Fallback safety when skipping or auto-simming if openers/bowler were unset
    if (options.allowAiResolvePending && (state.strikerId === null || state.nonStrikerId === null)) {
      const remaining = batLineup.playingXiIds.filter((id) => !state.usedBatterIds.includes(id));
      while ((state.strikerId === null || state.nonStrikerId === null) && remaining.length > 0) {
        const pickId = chooseAiNextBatter(
          remaining.map((id) => pMap.get(id)!).filter(Boolean),
          match.oversLimit - state.legalBalls / 6,
        );
        remaining.splice(remaining.indexOf(pickId), 1);
        if (state.strikerId === null) state.strikerId = pickId;
        else state.nonStrikerId = pickId;
        state.usedBatterIds.push(pickId);
        state.battingStats[String(pickId)] = {
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          out: false,
          dismissal: 'not out',
          position: state.usedBatterIds.length,
        };
      }
    }
    if (options.allowAiResolvePending && state.currentBowlerId === null) {
      const bid = chooseAiNextBowler(
        bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
        state.bowlerBallsMap,
        state.lastBowlerId,
        match.oversLimit,
        match.pitchType,
        Math.floor(state.legalBalls / 6),
        state.inningsNumber >= 3,
      );
      state.currentBowlerId = bid;
      ensureBowlerStatEntry(state, bid);
    }

    if (state.strikerId === null || state.nonStrikerId === null || state.currentBowlerId === null) {
      resultStatus = 'paused';
      await tx.update(matches).set({ liveState: state }).where(eq(matches.id, matchId));
      return;
    }

    const striker = pMap.get(state.strikerId)!;
    const nonStriker = pMap.get(state.nonStrikerId)!;
    const bowler = pMap.get(state.currentBowlerId)!;

    const prevOverNumber = Math.floor(state.legalBalls / 6);
    const outcome = simulateDelivery({
      state,
      striker,
      nonStriker,
      bowler,
      conditions: {
        venue: match.venue,
        pitchType: match.pitchType,
        weather: match.weather,
        dewFactor: match.dewFactor,
        oversLimit: match.oversLimit,
        inningsNumber: state.inningsNumber,
      },
    });

    const isFreeHitBall = state.freeHit;
    state.rngState = outcome.newRngState;
    state.runs += outcome.totalRuns;

    // Update extras
    if (outcome.extraType === 'wide') state.extras.wides += outcome.extras;
    if (outcome.extraType === 'no_ball') state.extras.noBalls += outcome.extras;
    if (outcome.extraType === 'bye') state.extras.byes += outcome.extras;
    if (outcome.extraType === 'leg_bye') state.extras.legByes += outcome.extras;

    // Update batting stats
    const stKey = String(striker.id);
    if (!state.battingStats[stKey]) {
      state.battingStats[stKey] = { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: state.usedBatterIds.length };
    }
    if (outcome.extraType !== 'wide') {
      state.battingStats[stKey].balls += 1;
    }
    state.battingStats[stKey].runs += outcome.runsBatter;
    if (outcome.runsBatter === 4) state.battingStats[stKey].fours += 1;
    if (outcome.runsBatter === 6) state.battingStats[stKey].sixes += 1;

    // Update bowling stats
    const bwKey = String(bowler.id);
    if (!state.bowlingStats[bwKey]) {
      state.bowlingStats[bwKey] = { balls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0, maidens: 0, overRunsStart: 0 };
    }
    if (outcome.extraType === 'wide') state.bowlingStats[bwKey].wides += 1;
    if (outcome.extraType === 'no_ball') state.bowlingStats[bwKey].noBalls += 1;
    if (outcome.extraType !== 'bye' && outcome.extraType !== 'leg_bye') {
      state.bowlingStats[bwKey].runs += outcome.totalRuns;
    }
    if (outcome.isLegal) {
      state.legalBalls += 1;
      state.bowlingStats[bwKey].balls += 1;
      state.bowlerBallsMap[bwKey] = (state.bowlerBallsMap[bwKey] ?? 0) + 1;
      state.freeHit = false;
    } else if (outcome.extraType === 'no_ball') {
      state.freeHit = true;
    }

    // Track current over tags
    if (state.legalBalls > 0 && (state.legalBalls - 1) % 6 === 0 && outcome.isLegal && state.currentOverBalls.length >= 6) {
      state.currentOverBalls = [];
    }
    state.currentOverBalls.push(outcome.ballTag);

    // Handle wicket
    let dismissedPlayerId: number | null = null;
    if (outcome.isWicket) {
      state.wickets += 1;
      dismissedPlayerId = outcome.dismissedRole === 'non_striker' ? nonStriker.id : striker.id;
      const dKey = String(dismissedPlayerId);
      if (state.battingStats[dKey]) {
        state.battingStats[dKey].out = true;
        state.battingStats[dKey].dismissal =
          outcome.wicketType === 'run_out'
            ? 'run out'
            : `${outcome.wicketType} b ${bowler.name}`;
      }
      state.dismissedIds.push(dismissedPlayerId);
      if (outcome.wicketType !== 'run_out') {
        state.bowlingStats[bwKey].wickets += 1;
      }
      if (dismissedPlayerId === state.strikerId) state.strikerId = null;
      else state.nonStrikerId = null;
    }

    // Rotate strike on odd runs
    if (outcome.runsBatter % 2 === 1 || ((outcome.extraType === 'bye' || outcome.extraType === 'leg_bye') && outcome.extras % 2 === 1)) {
      const tmp = state.strikerId;
      state.strikerId = state.nonStrikerId;
      state.nonStrikerId = tmp;
    }

    const scoreAfter = `${state.runs}/${state.wickets} (${formatOvers(state.legalBalls)})`;
    state.lastEventText = outcome.commentary;
    commentaryText = outcome.commentary;

    // Persist delivery record
    const existingSeq = await tx
      .select({ seq: matchDeliveries.sequenceNumber })
      .from(matchDeliveries)
      .where(eq(matchDeliveries.matchId, matchId))
      .orderBy(desc(matchDeliveries.sequenceNumber))
      .limit(1);
    const seq = (existingSeq[0]?.seq ?? 0) + 1;

    await tx.insert(matchDeliveries).values({
      matchId,
      inningsNumber: state.inningsNumber,
      overNumber: prevOverNumber,
      ballInOver: outcome.isLegal ? ((state.legalBalls - 1) % 6) + 1 : (state.legalBalls % 6) + 1,
      sequenceNumber: seq,
      battingTeamId: state.battingTeamId,
      bowlingTeamId: state.bowlingTeamId,
      batterId: striker.id,
      nonStrikerId: nonStriker.id,
      bowlerId: bowler.id,
      runsBatter: outcome.runsBatter,
      extras: outcome.extras,
      extraType: outcome.extraType,
      totalRuns: outcome.totalRuns,
      isLegal: outcome.isLegal,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedPlayerId,
      isFreeHit: isFreeHitBall,
      scoreAfter,
      commentary: outcome.commentary,
    });

    // Determine innings completion
    const isSuperOver = state.inningsNumber >= 3;
    const effectiveOversLimit = isSuperOver ? 1 : match.oversLimit;
    const maxWickets = isSuperOver ? 2 : 10;
    const targetReached = state.target !== null && state.runs >= state.target;
    const allOut = state.wickets >= maxWickets;
    const oversDone = state.legalBalls >= effectiveOversLimit * 6;
    const inningsOver = targetReached || allOut || oversDone;

    // Maiden check at end of over
    const endOfOver = outcome.isLegal && state.legalBalls > 0 && state.legalBalls % 6 === 0;
    if (endOfOver) {
      if (state.bowlingStats[bwKey].runs - state.bowlingStats[bwKey].overRunsStart === 0) {
        state.bowlingStats[bwKey].maidens += 1;
      }
      state.lastBowlerId = bowler.id;
      // End-of-over strike rotation
      const tmp = state.strikerId;
      state.strikerId = state.nonStrikerId;
      state.nonStrikerId = tmp;
    }

    if (inningsOver) {
      // Save innings snapshot & player stats to DB
      state.inningsHistory.push({
        inningsNumber: state.inningsNumber,
        battingTeamId: state.battingTeamId,
        bowlingTeamId: state.bowlingTeamId,
        runs: state.runs,
        wickets: state.wickets,
        legalBalls: state.legalBalls,
        extras: { ...state.extras },
        allOut,
        completed: true,
      });

      await persistPlayerStatsFromInnings(tx, match.tournamentId, match.id, state);

      // Score text updates
      const isHomeBatting = state.battingTeamId === match.homeTeamId;
      const scoreLabel = `${state.runs}/${state.wickets} (${formatOvers(state.legalBalls)})`;
      const scorePatch =
        state.inningsNumber <= 2
          ? isHomeBatting
            ? { homeScoreText: scoreLabel }
            : { awayScoreText: scoreLabel }
          : {};

      if (state.inningsNumber === 1 || state.inningsNumber === 3) {
        // Transition to 2nd innings (or Super Over 2nd innings)
        const nextInnings = state.inningsNumber + 1;
        const nextBatTeamId = state.bowlingTeamId;
        const nextBowlTeamId = state.battingTeamId;
        const nextBatLineup = lineups.find((l) => l.teamId === nextBatTeamId)!;
        const nextBowlLineup = lineups.find((l) => l.teamId === nextBowlTeamId)!;
        const nextBatTeam = teams.find((t) => t.id === nextBatTeamId)!;
        const nextBowlTeam = teams.find((t) => t.id === nextBowlTeamId)!;
        const isNextBatAi =
          nextBatTeam.isAi ||
          nextBatTeam.aiTakeoverActive ||
          Boolean(state.autoSimTeams?.[String(nextBatTeamId)]);
        const isNextBowlAi =
          nextBowlTeam.isAi ||
          nextBowlTeam.aiTakeoverActive ||
          Boolean(state.autoSimTeams?.[String(nextBowlTeamId)]);

        const nextOpeningBowlerId = isNextBowlAi
          ? chooseAiNextBowler(
              nextBowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
              {},
              null,
              nextInnings >= 3 ? 1 : match.oversLimit,
              match.pitchType,
              0,
              nextInnings >= 3,
            )
          : null;

        const nextState = createInitialInningsState({
          inningsNumber: nextInnings,
          battingTeamId: nextBatTeamId,
          bowlingTeamId: nextBowlTeamId,
          battingOrder: nextBatLineup.playingXiIds,
          bowlerId: nextOpeningBowlerId,
          target: state.runs + 1,
          rngState: state.rngState,
          previousHistory: state.inningsHistory,
          previousBattingOrders: state.battingOrderByTeam,
          impactUsedByTeam: state.impactUsedByTeam,
          superOverRound: state.superOverRound,
        });
        nextState.autoSimTeams = { ...(state.autoSimTeams ?? {}) };
        nextState.impactOutByTeam = { ...(state.impactOutByTeam ?? {}) };
        const aiField = chooseAiFieldSetting({
          currentOver: 0,
          oversLimit: nextInnings >= 3 ? 1 : match.oversLimit,
          wickets: 0,
          target: state.runs + 1,
          runs: 0,
          legalBalls: 0,
          pitchType: match.pitchType,
          isSuperOver: nextInnings >= 3,
        });
        nextState.fieldSetting = aiField.setting;
        nextState.fieldPlacement = aiField.placement;

        if (!isNextBatAi && nextInnings === 2) {
          nextState.strikerId = null;
          nextState.nonStrikerId = null;
          nextState.usedBatterIds = [];
          nextState.battingStats = {};
          nextState.pendingDecision = {
            type: 'openers',
            teamId: nextBatTeamId,
            eligiblePlayerIds: nextBatLineup.playingXiIds,
            deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
            reason: `Target is ${state.runs + 1}. Select your two opening batters.`,
          };
        } else if (!isNextBowlAi) {
          nextState.pendingDecision = {
            type: 'bowler',
            teamId: nextBowlTeamId,
            eligiblePlayerIds: nextBowlLineup.playingXiIds,
            deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
            reason: `Target is ${state.runs + 1}. Select your opening bowler.`,
          };
        }
        nextState.lastEventText = `Innings break! Target set at ${state.runs + 1}.`;
        nextState.skipRequest = null;

        await tx
          .update(matches)
          .set({
            ...scorePatch,
            liveState: nextState,
            updatedAt: new Date(),
          })
          .where(eq(matches.id, matchId));
        resultStatus = 'innings_complete';
        return;
      }

      // Check for TIE -> Super Over!
      const prevInn = state.inningsHistory[state.inningsHistory.length - 2];
      if (state.runs === prevInn.runs) {
        // Launch Super Over!
        const nextSoBatId = state.battingTeamId; // Team chasing bats first in Super Over per cricket rules
        const nextSoBowlId = state.bowlingTeamId;
        const soBatLineup = lineups.find((l) => l.teamId === nextSoBatId)!;
        const soBowlLineup = lineups.find((l) => l.teamId === nextSoBowlId)!;
        const soBowlerId = chooseAiNextBowler(
          soBowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
          {},
          null,
          1,
          match.pitchType,
          0,
          true,
        );
        const soState = createInitialInningsState({
          inningsNumber: 3,
          battingTeamId: nextSoBatId,
          bowlingTeamId: nextSoBowlId,
          battingOrder: soBatLineup.playingXiIds.slice(0, 3),
          bowlerId: soBowlerId,
          target: null,
          rngState: state.rngState,
          previousHistory: state.inningsHistory,
          previousBattingOrders: state.battingOrderByTeam,
          impactUsedByTeam: state.impactUsedByTeam,
          superOverRound: state.superOverRound + 1,
        });
        soState.impactOutByTeam = { ...(state.impactOutByTeam ?? {}) };
        soState.lastEventText = 'SCORES LEVEL! Match heads to a Super Over!';
        await tx
          .update(matches)
          .set({ ...scorePatch, liveState: soState, updatedAt: new Date() })
          .where(eq(matches.id, matchId));
        resultStatus = 'innings_complete';
        return;
      }

      // MATCH COMPLETED! Determine winner and update points table + NRR!
      const winnerTeamId = state.runs > prevInn.runs ? state.battingTeamId : state.bowlingTeamId;
      const loserTeamId = winnerTeamId === state.battingTeamId ? state.bowlingTeamId : state.battingTeamId;
      const isSuperOverWin = state.inningsNumber === 4;

      const allFranchises = await tx.select().from(franchises);
      const fMap = new Map(allFranchises.map((f) => [f.id, f]));
      const winnerFranchise = fMap.get(teams.find((t) => t.id === winnerTeamId)!.franchiseId)!;
      const margin = isSuperOverWin
        ? `${winnerFranchise.shortName} won the Super Over`
        : state.runs > prevInn.runs
          ? `${winnerFranchise.shortName} won by ${maxWickets - state.wickets} wicket${maxWickets - state.wickets === 1 ? '' : 's'}`
          : `${winnerFranchise.shortName} won by ${prevInn.runs - state.runs} run${prevInn.runs - state.runs === 1 ? '' : 's'}`;

      // Pick Player of the Match from match stats
      const matchStatsRows = await tx
        .select()
        .from(playerMatchStats)
        .where(eq(playerMatchStats.matchId, matchId));
      let bestPid: number | null = null;
      let bestScore = -1;
      for (const s of matchStatsRows) {
        const val = s.runsScored + s.wickets * 24 + s.sixes * 2 + (s.teamId === winnerTeamId ? 15 : 0);
        if (val > bestScore) {
          bestScore = val;
          bestPid = s.playerId;
        }
      }

      state.pendingDecision = null;
      state.skipRequest = null;
      state.lastEventText = `MATCH OVER — ${margin}!`;

      await tx
        .update(matches)
        .set({
          ...scorePatch,
          status: 'completed',
          winnerTeamId,
          resultSummary: margin,
          playerOfMatchId: bestPid,
          liveState: state,
          updatedAt: new Date(),
        })
        .where(eq(matches.id, matchId));

      // Update league points table & NRR strictly for league matches
      if (match.stage === 'league') {
        const inn1 = state.inningsHistory[0];
        const inn2 = state.inningsHistory[1];
        const maxBalls = match.oversLimit * 6;
        const inn1BallsNrr = inn1.allOut ? maxBalls : Math.min(maxBalls, inn1.legalBalls);
        const inn2BallsNrr = inn2.allOut ? maxBalls : Math.min(maxBalls, inn2.legalBalls);

        const updateStandings = async (
          tid: number,
          wonMatch: boolean,
          rf: number,
          bf: number,
          ra: number,
          ba: number,
        ) => {
          const [t] = await tx.select().from(tournamentTeams).where(eq(tournamentTeams.id, tid)).for('update');
          const nextPlayed = t.played + 1;
          const nextWon = t.won + (wonMatch ? 1 : 0);
          const nextLost = t.lost + (wonMatch ? 0 : 1);
          const nextPoints = t.points + (wonMatch ? 2 : 0);
          const nextRf = t.runsFor + rf;
          const nextBf = t.ballsFacedFor + bf;
          const nextRa = t.runsAgainst + ra;
          const nextBa = t.ballsBowledAgainst + ba;
          const nrr = computeNrr(nextRf, nextBf, nextRa, nextBa);
          await tx
            .update(tournamentTeams)
            .set({
              played: nextPlayed,
              won: nextWon,
              lost: nextLost,
              points: nextPoints,
              runsFor: nextRf,
              ballsFacedFor: nextBf,
              runsAgainst: nextRa,
              ballsBowledAgainst: nextBa,
              nrr,
            })
            .where(eq(tournamentTeams.id, tid));
        };

        await updateStandings(
          inn1.battingTeamId,
          inn1.battingTeamId === winnerTeamId,
          inn1.runs,
          inn1BallsNrr,
          inn2.runs,
          inn2BallsNrr,
        );
        await updateStandings(
          inn2.battingTeamId,
          inn2.battingTeamId === winnerTeamId,
          inn2.runs,
          inn2BallsNrr,
          inn1.runs,
          inn1BallsNrr,
        );
      }

      void loserTeamId;
      tournamentIdForPlayoffs = match.tournamentId;
      resultStatus = 'match_complete';
      return;
    }

    // Check mandatory human batter decision after a wicket (respects autoSimTeams)
    if (outcome.isWicket) {
      const remaining = batLineup.playingXiIds.filter((id) => !state.usedBatterIds.includes(id));
      if (remaining.length > 0) {
        const isBatAuto =
          batTeam.isAi ||
          batTeam.aiTakeoverActive ||
          Boolean(state.autoSimTeams?.[String(batTeam.id)]) ||
          Boolean(options.allowAiResolvePending);
        if (isBatAuto) {
          const nextBatId = chooseAiNextBatter(
            remaining.map((id) => pMap.get(id)!).filter(Boolean),
            effectiveOversLimit - state.legalBalls / 6,
          );
          if (state.strikerId === null) state.strikerId = nextBatId;
          else state.nonStrikerId = nextBatId;
          state.usedBatterIds.push(nextBatId);
          state.battingStats[String(nextBatId)] = {
            runs: 0,
            balls: 0,
            fours: 0,
            sixes: 0,
            out: false,
            dismissal: 'not out',
            position: state.usedBatterIds.length,
          };
        } else {
          // MANDATORY PAUSE for human batting owner!
          state.pendingDecision = {
            type: 'batter',
            teamId: batTeam.id,
            eligiblePlayerIds: remaining,
            deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
            reason: `WICKET! ${pMap.get(dismissedPlayerId!)?.name ?? 'Batter'} is out. Select the next batter.`,
          };
          state.skipRequest = null;
          resultStatus = 'paused';
        }
      }
    }

    // Check mandatory human bowler decision at end of over (if not already paused for batter)
    if (endOfOver && !state.pendingDecision && !inningsOver) {
      const nextOverNum = Math.floor(state.legalBalls / 6);
      const limitBalls = maxOversPerBowler(effectiveOversLimit, isSuperOver) * 6;
      let eligibleBowlers = bowlLineup.playingXiIds.filter(
        (id) => (state.bowlerBallsMap[String(id)] ?? 0) < limitBalls && id !== state.lastBowlerId,
      );
      if (eligibleBowlers.length === 0) {
        eligibleBowlers = bowlLineup.playingXiIds.filter((id) => id !== state.lastBowlerId);
      }
      if (eligibleBowlers.length === 0) {
        eligibleBowlers = [...bowlLineup.playingXiIds];
      }
      const allowEndOfOverAi = options.allowAiResolveEndOfOver ?? options.allowAiResolvePending;
      const isBowlAuto =
        bowlTeam.isAi ||
        bowlTeam.aiTakeoverActive ||
        Boolean(state.autoSimTeams?.[String(bowlTeam.id)]) ||
        Boolean(allowEndOfOverAi);

      if (isBowlAuto) {
        const nextBowlerId = chooseAiNextBowler(
          bowlLineup.playingXiIds.map((id) => pMap.get(id)!).filter(Boolean),
          state.bowlerBallsMap,
          state.lastBowlerId,
          effectiveOversLimit,
          match.pitchType,
          nextOverNum,
          isSuperOver,
        );
        state.currentBowlerId = nextBowlerId;
        state.currentOverBalls = [];
        ensureBowlerStatEntry(state, nextBowlerId);
        // AI automatically sets the best rule-compliant field for the new over!
        const aiField = chooseAiFieldSetting({
          currentOver: nextOverNum,
          oversLimit: effectiveOversLimit,
          wickets: state.wickets,
          target: state.target,
          runs: state.runs,
          legalBalls: state.legalBalls,
          pitchType: match.pitchType,
          isSuperOver,
        });
        state.fieldSetting = aiField.setting;
        state.fieldPlacement = aiField.placement;
      } else {
        // Keep manual field compliant when Powerplay changes
        if (state.fieldPlacement) {
          state.fieldPlacement = enforceFieldRules(state.fieldPlacement, nextOverNum, effectiveOversLimit, isSuperOver);
          state.fieldSetting = state.fieldPlacement.preset;
        }
        state.currentBowlerId = null;
        // MANDATORY PAUSE for human bowling owner!
        state.pendingDecision = {
          type: 'bowler',
          teamId: bowlTeam.id,
          eligiblePlayerIds: eligibleBowlers,
          deadlineAt: new Date(Date.now() + 45 * 1000).toISOString(),
          reason: `End of over ${nextOverNum}. Select your next bowler.`,
        };
        state.skipRequest = null;
        resultStatus = 'paused';
      }
    }

    await tx
      .update(matches)
      .set({ liveState: state, updatedAt: new Date() })
      .where(eq(matches.id, matchId));
  });

  if (tournamentIdForPlayoffs) {
    if (!options.skipAutoSim) {
      await autoSimulatePendingAiMatches(tournamentIdForPlayoffs);
      generateAiLeagueTrades(tournamentIdForPlayoffs).catch(() => {});
    }
    await maybeAdvancePlayoffs(tournamentIdForPlayoffs);
    broadcastRoom(`tournament:${tournamentIdForPlayoffs}`, 'tournament_update', {
      tournamentId: tournamentIdForPlayoffs,
    });
  }
  if (!options.suppressBroadcast) {
    broadcastRoom(`match:${matchId}`, 'match_update', { matchId, status: resultStatus, commentary: commentaryText });
  }
  return { status: resultStatus, commentary: commentaryText };
}

async function persistPlayerStatsFromInnings(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  tournamentId: number,
  matchId: number,
  state: MatchLiveState,
) {
  for (const [pidStr, b] of Object.entries(state.battingStats)) {
    const playerId = Number(pidStr);
    await tx
      .insert(playerMatchStats)
      .values({
        tournamentId,
        matchId,
        teamId: state.battingTeamId,
        playerId,
        runsScored: b.runs,
        ballsFaced: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        isOut: b.out,
        dismissalText: b.dismissal,
        battingPosition: b.position,
      })
      .onConflictDoUpdate({
        target: [playerMatchStats.matchId, playerMatchStats.playerId],
        set: {
          runsScored: b.runs,
          ballsFaced: b.balls,
          fours: b.fours,
          sixes: b.sixes,
          isOut: b.out,
          dismissalText: b.dismissal,
          battingPosition: b.position,
        },
      });
  }

  for (const [pidStr, bw] of Object.entries(state.bowlingStats)) {
    const playerId = Number(pidStr);
    await tx
      .insert(playerMatchStats)
      .values({
        tournamentId,
        matchId,
        teamId: state.bowlingTeamId,
        playerId,
        ballsBowled: bw.balls,
        runsConceded: bw.runs,
        wickets: bw.wickets,
        maidens: bw.maidens,
        wides: bw.wides,
        noBalls: bw.noBalls,
      })
      .onConflictDoUpdate({
        target: [playerMatchStats.matchId, playerMatchStats.playerId],
        set: {
          ballsBowled: bw.balls,
          runsConceded: bw.runs,
          wickets: bw.wickets,
          maidens: bw.maidens,
          wides: bw.wides,
          noBalls: bw.noBalls,
        },
      });
  }
}

export async function executeSkip(matchId: number, mode: 'over' | 'innings'): Promise<{
  ballsSimulated: number;
  stoppedReason: string;
}> {
  let ballsSimulated = 0;
  let stoppedReason = 'completed';

  const startMatch = (await db.select().from(matches).where(eq(matches.id, matchId)).limit(1))[0];
  if (!startMatch?.liveState) return { ballsSimulated: 0, stoppedReason: 'not_active' };

  const startInnings = startMatch.liveState.inningsNumber;
  const targetOver = Math.floor(startMatch.liveState.legalBalls / 6) + 1;
  const maxIterations = mode === 'over' ? 30 : 260;

  for (let i = 0; i < maxIterations; i++) {
    const res = await stepOneDelivery(matchId, {
      allowAiResolvePending: mode === 'innings',
      allowAiResolveEndOfOver: mode === 'innings',
      suppressBroadcast: true,
    });
    if (res.status === 'paused') {
      stoppedReason = 'paused';
      break;
    }
    ballsSimulated++;
    if (res.status === 'innings_complete' || res.status === 'match_complete') {
      stoppedReason = res.status;
      break;
    }
    if (mode === 'over') {
      const m = (await db.select().from(matches).where(eq(matches.id, matchId)).limit(1))[0];
      if (!m?.liveState || m.liveState.inningsNumber !== startInnings || Math.floor(m.liveState.legalBalls / 6) >= targetOver) {
        stoppedReason = 'over_complete';
        break;
      }
    }
  }

  // Ensure no stale skip request remains after skip finishes
  const latest = (await db.select().from(matches).where(eq(matches.id, matchId)).limit(1))[0];
  if (latest?.liveState?.skipRequest) {
    const cleaned = structuredClone(latest.liveState);
    cleaned.skipRequest = null;
    await db.update(matches).set({ liveState: cleaned, updatedAt: new Date() }).where(eq(matches.id, matchId));
  }

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId, status: stoppedReason });
  return { ballsSimulated, stoppedReason };
}

const autoSimInFlight = new Set<number>();

/**
 * Automatically simulates AI-vs-AI league matches that appear before the next incomplete
 * non-AI league match, OR all remaining AI-vs-AI league matches once every non-AI
 * league match has finished.
 */
export async function autoSimulatePendingAiMatches(tournamentId: number): Promise<number> {
  if (autoSimInFlight.has(tournamentId)) return 0;
  autoSimInFlight.add(tournamentId);
  let simulatedCount = 0;

  try {
    const teams = await db
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.tournamentId, tournamentId));
    const teamMap = new Map(teams.map((t) => [t.id, t]));

    const leagueMatches = await db
      .select()
      .from(matches)
      .where(and(eq(matches.tournamentId, tournamentId), eq(matches.stage, 'league')))
      .orderBy(asc(matches.matchNumber));

    const isTeamAi = (teamId: number | null) => {
      if (!teamId) return false;
      const t = teamMap.get(teamId);
      return Boolean(t && (t.isAi || t.aiTakeoverActive));
    };

    const nextNonAiMatch = leagueMatches.find(
      (m) => m.status !== 'completed' && (!isTeamAi(m.homeTeamId) || !isTeamAi(m.awayTeamId)),
    );

    const toSimulate = leagueMatches.filter((m) => {
      if (m.status === 'completed') return false;
      if (!m.homeTeamId || !m.awayTeamId) return false;
      const bothAi = isTeamAi(m.homeTeamId) && isTeamAi(m.awayTeamId);
      if (!bothAi) return false;
      return nextNonAiMatch ? m.matchNumber < nextNonAiMatch.matchNumber : true;
    });

    for (const m of toSimulate) {
      await simulateFullAiMatch(m.id, { skipAutoSim: true });
      simulatedCount++;
    }
  } catch (err) {
    console.error(`Auto-sim AI matches failed for tournament ${tournamentId}:`, err);
  } finally {
    autoSimInFlight.delete(tournamentId);
  }

  return simulatedCount;
}

export async function simulateFullAiMatch(
  matchId: number,
  options: { skipAutoSim?: boolean } = {},
): Promise<void> {
  const [m] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!m) throw new Error('Match not found.');

  const teams = await db
    .select()
    .from(tournamentTeams)
    .where(eq(tournamentTeams.tournamentId, m.tournamentId));
  const home = teams.find((t) => t.id === m.homeTeamId);
  const away = teams.find((t) => t.id === m.awayTeamId);
  if (!home || !away) throw new Error('Teams not yet assigned.');
  const homeIsAi = home.isAi || home.aiTakeoverActive;
  const awayIsAi = away.isAi || away.aiTakeoverActive;
  if (!homeIsAi && !awayIsAi) {
    throw new Error('Quick Sim AI is not available for Human vs Human matches.');
  }

  await ensureAiLineups(matchId, true);

  if (m.status === 'scheduled' || m.status === 'lobby') {
    await setMatchReady(matchId, home.id, true);
    await setMatchReady(matchId, away.id, true);
  }
  const [afterToss] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (afterToss?.status === 'toss' && afterToss.tossWinnerTeamId) {
    await submitTossDecision(matchId, afterToss.tossWinnerTeamId, chooseAiTossDecision(afterToss.pitchType, afterToss.dewFactor));
  }

  for (let i = 0; i < 320; i++) {
    const res = await stepOneDelivery(matchId, {
      allowAiResolvePending: true,
      suppressBroadcast: true,
      skipAutoSim: true,
    });
    if (res.status === 'match_complete') break;
  }

  if (!options.skipAutoSim) {
    await autoSimulatePendingAiMatches(m.tournamentId);
    await maybeAdvancePlayoffs(m.tournamentId);
  }

  broadcastRoom(`match:${matchId}`, 'match_update', { matchId, status: 'match_complete' });
  broadcastRoom(`tournament:${m.tournamentId}`, 'tournament_update', { tournamentId: m.tournamentId });
}

export async function getTournamentMatchesList(tournamentId: number) {
  const rows = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, tournamentId))
    .orderBy(asc(matches.matchNumber));
  return rows;
}
