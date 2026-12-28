import { db } from '../db/index.ts';
import { franchises, players } from '../db/schema.ts';
import { IPL_FRANCHISES, IPL_PLAYERS } from '../data/ipl-seed.ts';
import { sql } from 'drizzle-orm';

let seedPromise: Promise<void> | null = null;

export async function ensureSeedData(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    try {
      const fCount = await db.select({ count: sql<number>`count(*)::int` }).from(franchises);
      if ((fCount[0]?.count ?? 0) < IPL_FRANCHISES.length) {
        await db.insert(franchises).values(IPL_FRANCHISES).onConflictDoNothing({ target: franchises.code });
      }

      // Sync IPL 2026 Mini-Auction squads safely via upsert on unique player name
      // (preserves existing player IDs so ongoing tournaments keep valid foreign keys!)
      for (const p of IPL_PLAYERS) {
        await db
          .insert(players)
          .values(p)
          .onConflictDoUpdate({
            target: players.name,
            set: {
              country: p.country,
              isOverseas: p.isOverseas,
              role: p.role,
              battingStyle: p.battingStyle,
              bowlingStyle: p.bowlingStyle,
              battingRating: p.battingRating,
              bowlingRating: p.bowlingRating,
              fieldingRating: p.fieldingRating,
              overallRating: p.overallRating,
              defaultFranchiseCode: p.defaultFranchiseCode,
              seasonEligibility: p.seasonEligibility,
              basePriceLakhs: p.basePriceLakhs,
              isCapped: p.isCapped,
              historicalMatches: p.historicalMatches,
              historicalRuns: p.historicalRuns,
              historicalWickets: p.historicalWickets,
              historicalSr: p.historicalSr,
              historicalEcon: p.historicalEcon,
            },
          });
      }
    } catch (error) {
      seedPromise = null;
      console.error('Seed data initialization failed:', error);
      throw new Error('Failed to initialize franchise and player catalog.', { cause: error });
    }
  })();
  return seedPromise;
}
