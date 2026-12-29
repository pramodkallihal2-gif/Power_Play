import crypto from 'crypto';
import { db } from '../db/index.ts';
import { matches, playerTrades, tournamentTeams, franchises, tournaments } from '../db/schema.ts';
import { VENUE_CONDITIONS } from '../data/ipl-seed.ts';
import { eq, and, asc } from 'drizzle-orm';

async function closeTradesForPlayoffs(tournamentId: number, reason: string): Promise<void> {
  await db
    .update(playerTrades)
    .set({
      status: 'cancelled',
      message: reason,
      resolvedAt: new Date(),
    })
    .where(and(eq(playerTrades.tournamentId, tournamentId), eq(playerTrades.status, 'pending')));
}

export async function generateLeagueFixtures(tournamentId: number): Promise<number> {
  const existing = await db
    .select({ id: matches.id })
    .from(matches)
    .where(eq(matches.tournamentId, tournamentId))
    .limit(1);
  if (existing.length > 0) return 0;

  const [tournament] = await db
    .select()
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId))
    .limit(1);
  if (!tournament) throw new Error('Tournament not found.');

  const teams = await db
    .select({
      teamId: tournamentTeams.id,
      franchiseCode: franchises.code,
      homeVenue: franchises.homeVenue,
    })
    .from(tournamentTeams)
    .innerJoin(franchises, eq(tournamentTeams.franchiseId, franchises.id))
    .where(eq(tournamentTeams.tournamentId, tournamentId));

  if (teams.length < 2) {
    throw new Error('At least two franchises are required to generate the schedule.');
  }

  // Circle method round-robin supporting any team count >= 2 (adds BYE slot for odd counts)
  type TeamSlot = (typeof teams)[number] | null;
  const arr: TeamSlot[] = [...teams];
  if (arr.length % 2 === 1) {
    arr.push(null); // BYE for odd number of human teams
  }
  const legs = tournament.matchesPerOpponent === 2 ? 2 : 1;
  const rows: Array<typeof matches.$inferInsert> = [];
  let matchNumber = 1;
  const startTime = Date.now() + 60 * 60 * 1000;

  for (let leg = 0; leg < legs; leg++) {
    const circle = [...arr];
    for (let round = 0; round < circle.length - 1; round++) {
      for (let i = 0; i < circle.length / 2; i++) {
        const a = circle[i];
        const b = circle[circle.length - 1 - i];
        if (!a || !b) continue; // skip BYE pairing
        const home = (round + i + leg) % 2 === 0 ? a : b;
        const away = home.teamId === a.teamId ? b : a;
        const cond =
          VENUE_CONDITIONS.find((v) => v.venue === home.homeVenue) ?? VENUE_CONDITIONS[matchNumber % VENUE_CONDITIONS.length];

        rows.push({
          tournamentId,
          matchNumber,
          stage: 'league',
          homeTeamId: home.teamId,
          awayTeamId: away.teamId,
          venue: cond.venue,
          pitchType: cond.pitchType,
          weather: cond.weather,
          dewFactor: cond.dewFactor,
          scheduledAt: new Date(startTime + (matchNumber - 1) * 4 * 60 * 60 * 1000),
          status: 'scheduled',
          oversLimit: tournament.oversPerInnings,
          rngSeed: crypto.randomBytes(16).toString('hex'),
        });
        matchNumber++;
      }
      // Rotate keeping index 0 fixed
      const last = circle.pop()!;
      circle.splice(1, 0, last);
    }
  }

  await db.insert(matches).values(rows);
  return rows.length;
}

export async function maybeAdvancePlayoffs(tournamentId: number): Promise<string | null> {
  const [tournament] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!tournament || tournament.status === 'completed') return null;

  const allMatches = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, tournamentId))
    .orderBy(asc(matches.matchNumber));

  const leagueMatches = allMatches.filter((m) => m.stage === 'league');
  const allLeagueDone = leagueMatches.length > 0 && leagueMatches.every((m) => m.status === 'completed');

  if (!allLeagueDone) return null;

  const q1 = allMatches.find((m) => m.stage === 'qualifier1');
  const elim = allMatches.find((m) => m.stage === 'eliminator');
  const q2 = allMatches.find((m) => m.stage === 'qualifier2');
  const finalMatch = allMatches.find((m) => m.stage === 'final');

  const maxMatchNum = allMatches.reduce((mx, m) => Math.max(mx, m.matchNumber), 0);

  const loadSortedTeams = async () => {
    const teams = await db
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.tournamentId, tournamentId));
    teams.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.nrr !== a.nrr) return b.nrr - a.nrr;
      return b.won - a.won;
    });
    return teams;
  };

  // Crown champion once Final finishes (works for 2-team, 3-team, and 4+ team formats)
  if (finalMatch && finalMatch.status === 'completed' && finalMatch.winnerTeamId) {
    await db
      .update(tournaments)
      .set({
        status: 'completed',
        tradeWindowClosedByHost: true,
        championTeamId: finalMatch.winnerTeamId,
        updatedAt: new Date(),
      })
      .where(and(eq(tournaments.id, tournamentId)));
    await closeTradesForPlayoffs(tournamentId, 'Expired — trade window closed automatically after playoffs.');
    return 'tournament_completed';
  }

  const teams = await loadSortedTeams();

  // 2-team Human-Only format: Direct Final (1st vs 2nd)
  if (teams.length === 2) {
    if (!finalMatch) {
      await db.insert(matches).values({
        tournamentId,
        matchNumber: maxMatchNum + 1,
        stage: 'final',
        homeTeamId: teams[0].id,
        awayTeamId: teams[1].id,
        venue: VENUE_CONDITIONS[8].venue,
        pitchType: VENUE_CONDITIONS[8].pitchType,
        weather: VENUE_CONDITIONS[8].weather,
        dewFactor: VENUE_CONDITIONS[8].dewFactor,
        scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
        status: 'scheduled',
        oversLimit: tournament.oversPerInnings,
        rngSeed: crypto.randomBytes(16).toString('hex'),
      });
      await db
        .update(tournaments)
        .set({ status: 'playoffs', tradeWindowClosedByHost: true, updatedAt: new Date() })
        .where(eq(tournaments.id, tournamentId));
      await closeTradesForPlayoffs(tournamentId, 'Expired — trade window closed automatically for playoffs.');
      return 'final_created';
    }
    return null;
  }

  // 3-team Human-Only format: Eliminator (2nd vs 3rd) -> Final (1st vs Eliminator winner)
  if (teams.length === 3) {
    if (!elim) {
      await db.insert(matches).values({
        tournamentId,
        matchNumber: maxMatchNum + 1,
        stage: 'eliminator',
        homeTeamId: teams[1].id,
        awayTeamId: teams[2].id,
        venue: VENUE_CONDITIONS[0].venue,
        pitchType: VENUE_CONDITIONS[0].pitchType,
        weather: VENUE_CONDITIONS[0].weather,
        dewFactor: VENUE_CONDITIONS[0].dewFactor,
        scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
        status: 'scheduled',
        oversLimit: tournament.oversPerInnings,
        rngSeed: crypto.randomBytes(16).toString('hex'),
      });
      await db
        .update(tournaments)
        .set({ status: 'playoffs', tradeWindowClosedByHost: true, updatedAt: new Date() })
        .where(eq(tournaments.id, tournamentId));
      await closeTradesForPlayoffs(tournamentId, 'Expired — trade window closed automatically for playoffs.');
      return 'playoffs_created';
    }
    if (elim.status === 'completed' && !finalMatch && elim.winnerTeamId) {
      await db.insert(matches).values({
        tournamentId,
        matchNumber: maxMatchNum + 1,
        stage: 'final',
        homeTeamId: teams[0].id,
        awayTeamId: elim.winnerTeamId,
        venue: VENUE_CONDITIONS[8].venue,
        pitchType: VENUE_CONDITIONS[8].pitchType,
        weather: VENUE_CONDITIONS[8].weather,
        dewFactor: VENUE_CONDITIONS[8].dewFactor,
        scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        status: 'scheduled',
        oversLimit: tournament.oversPerInnings,
        rngSeed: crypto.randomBytes(16).toString('hex'),
      });
      return 'final_created';
    }
    return null;
  }

  // Standard 4+ team IPL Top-4 Playoffs: Q1 + Eliminator -> Q2 -> Final
  if (!q1 || !elim) {
    const top4 = teams.slice(0, 4);
    const now = Date.now() + 2 * 60 * 60 * 1000;
    const toInsert: Array<typeof matches.$inferInsert> = [
      {
        tournamentId,
        matchNumber: maxMatchNum + 1,
        stage: 'qualifier1',
        homeTeamId: top4[0].id,
        awayTeamId: top4[1].id,
        venue: VENUE_CONDITIONS[1].venue,
        pitchType: VENUE_CONDITIONS[1].pitchType,
        weather: VENUE_CONDITIONS[1].weather,
        dewFactor: VENUE_CONDITIONS[1].dewFactor,
        scheduledAt: new Date(now),
        status: 'scheduled',
        oversLimit: tournament.oversPerInnings,
        rngSeed: crypto.randomBytes(16).toString('hex'),
      },
      {
        tournamentId,
        matchNumber: maxMatchNum + 2,
        stage: 'eliminator',
        homeTeamId: top4[2].id,
        awayTeamId: top4[3].id,
        venue: VENUE_CONDITIONS[0].venue,
        pitchType: VENUE_CONDITIONS[0].pitchType,
        weather: VENUE_CONDITIONS[0].weather,
        dewFactor: VENUE_CONDITIONS[0].dewFactor,
        scheduledAt: new Date(now + 24 * 60 * 60 * 1000),
        status: 'scheduled',
        oversLimit: tournament.oversPerInnings,
        rngSeed: crypto.randomBytes(16).toString('hex'),
      },
    ];
    await db.insert(matches).values(toInsert);
    await db
      .update(tournaments)
      .set({ status: 'playoffs', tradeWindowClosedByHost: true, updatedAt: new Date() })
      .where(eq(tournaments.id, tournamentId));
    await closeTradesForPlayoffs(tournamentId, 'Expired — trade window closed automatically for playoffs.');
    return 'playoffs_created';
  }

  // Create Qualifier 2 once Q1 and Eliminator finish
  if (q1.status === 'completed' && elim.status === 'completed' && !q2) {
    const q1Loser = q1.winnerTeamId === q1.homeTeamId ? q1.awayTeamId : q1.homeTeamId;
    const elimWinner = elim.winnerTeamId;
    await db.insert(matches).values({
      tournamentId,
      matchNumber: maxMatchNum + 1,
      stage: 'qualifier2',
      homeTeamId: q1Loser,
      awayTeamId: elimWinner,
      venue: VENUE_CONDITIONS[3].venue,
      pitchType: VENUE_CONDITIONS[3].pitchType,
      weather: VENUE_CONDITIONS[3].weather,
      dewFactor: VENUE_CONDITIONS[3].dewFactor,
      scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      status: 'scheduled',
      oversLimit: tournament.oversPerInnings,
      rngSeed: crypto.randomBytes(16).toString('hex'),
    });
    return 'qualifier2_created';
  }

  // Create Final once Q1 and Q2 finish
  if (q1.status === 'completed' && q2 && q2.status === 'completed' && !finalMatch) {
    await db.insert(matches).values({
      tournamentId,
      matchNumber: maxMatchNum + 1,
      stage: 'final',
      homeTeamId: q1.winnerTeamId,
      awayTeamId: q2.winnerTeamId,
      venue: VENUE_CONDITIONS[8].venue,
      pitchType: VENUE_CONDITIONS[8].pitchType,
      weather: VENUE_CONDITIONS[8].weather,
      dewFactor: VENUE_CONDITIONS[8].dewFactor,
      scheduledAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
      status: 'scheduled',
      oversLimit: tournament.oversPerInnings,
      rngSeed: crypto.randomBytes(16).toString('hex'),
    });
    return 'final_created';
  }

  return null;
}
