import type { SimPlayer } from './cricket-engine.ts';
import { isSpinBowler, maxOversPerBowler } from './cricket-engine.ts';
import { nextBidIncrementLakhs } from '../lib/format.ts';
import {
  buildFieldPreset,
  getPowerplayOversLimit,
  type FieldPlacement,
  type FieldPreset,
} from '../lib/fielding.ts';

export interface AuctionMarketContext {
  remainingCount: number;
  remainingByRole: {
    batter: number;
    bowler: number;
    all_rounder: number;
    wicketkeeper: number;
  };
  remainingPacers: number;
  remainingSpinners: number;
  remainingIndianCapped: number;
  remainingStars: number; // overallRating >= 85
  round: number;
}

export interface AiTeamSnapshot {
  teamId: number;
  franchiseCode?: string;
  purseRemainingLakhs: number;
  totalPurseLakhs?: number;
  squad: SimPlayer[];
  minSquadSize: number;
  maxSquadSize: number;
  maxOverseas: number;
}

interface FranchiseStrategy {
  name: string;
  indianBias: number;
  experienceBias: number;
  allRounderBias: number;
  paceBias: number;
  spinBias: number;
  starAggression: number;
  bargainDiscipline: number;
}

function getFranchiseStrategy(code?: string, teamId = 0): FranchiseStrategy {
  const c = (code ?? '').toUpperCase();
  if (c === 'CSK') {
    return { name: 'All-Round Depth', indianBias: 0.14, experienceBias: 0.14, allRounderBias: 0.18, paceBias: 0.0, spinBias: 0.14, starAggression: 0.96, bargainDiscipline: 1.08 };
  }
  if (c === 'MI') {
    return { name: 'Core & Death Pace', indianBias: 0.16, experienceBias: 0.06, allRounderBias: 0.12, paceBias: 0.18, spinBias: -0.02, starAggression: 1.08, bargainDiscipline: 0.96 };
  }
  if (c === 'RCB') {
    return { name: 'Star Power', indianBias: 0.06, experienceBias: 0.04, allRounderBias: 0.08, paceBias: 0.08, spinBias: 0.02, starAggression: 1.15, bargainDiscipline: 0.88 };
  }
  if (c === 'KKR') {
    return { name: 'Spin & Power', indianBias: 0.08, experienceBias: 0.05, allRounderBias: 0.16, paceBias: 0.0, spinBias: 0.16, starAggression: 1.04, bargainDiscipline: 1.0 };
  }
  if (c === 'SRH') {
    return { name: 'Explosive Batting', indianBias: 0.04, experienceBias: 0.02, allRounderBias: 0.1, paceBias: 0.14, spinBias: -0.02, starAggression: 1.08, bargainDiscipline: 0.94 };
  }
  if (c === 'RR') {
    return { name: 'Balanced Value', indianBias: 0.12, experienceBias: 0.02, allRounderBias: 0.08, paceBias: 0.06, spinBias: 0.1, starAggression: 0.98, bargainDiscipline: 1.1 };
  }
  if (c === 'GT') {
    return { name: 'Bowling First', indianBias: 0.1, experienceBias: 0.06, allRounderBias: 0.12, paceBias: 0.12, spinBias: 0.1, starAggression: 1.0, bargainDiscipline: 1.05 };
  }
  if (c === 'DC') {
    return { name: 'Indian Core', indianBias: 0.16, experienceBias: 0.02, allRounderBias: 0.08, paceBias: 0.1, spinBias: 0.06, starAggression: 1.02, bargainDiscipline: 0.98 };
  }
  if (c === 'PBKS') {
    return { name: 'Aggressive Purse', indianBias: 0.06, experienceBias: 0.0, allRounderBias: 0.12, paceBias: 0.1, spinBias: 0.0, starAggression: 1.12, bargainDiscipline: 0.9 };
  }
  if (c === 'LSG') {
    return { name: 'Tactical All-Round', indianBias: 0.1, experienceBias: 0.06, allRounderBias: 0.15, paceBias: 0.12, spinBias: 0.08, starAggression: 1.02, bargainDiscipline: 1.04 };
  }
  // Deterministic fallback for custom codes
  const seed = teamId % 3;
  return {
    name: 'Balanced',
    indianBias: 0.09 + seed * 0.02,
    experienceBias: 0.05,
    allRounderBias: 0.1,
    paceBias: 0.06,
    spinBias: 0.06,
    starAggression: 1.0,
    bargainDiscipline: 1.0,
  };
}

export function selectAiRetentions(
  eligible: SimPlayer[],
  maxRetentions: number,
  retentionCosts: number[],
  totalPurse: number,
): number[] {
  if (maxRetentions <= 0 || eligible.length === 0) return [];
  const selected: number[] = [];
  let costSoFar = 0;

  // Ensure balanced core: pick highest overall value players with slight preference for Indian stars + top all-rounder/WK/bowler
  const scored = eligible.map((p) => {
    let score = p.overallRating;
    if (!p.isOverseas) score += 3.5;
    if (p.role === 'wicketkeeper' || p.role === 'all_rounder') score += 2.5;
    if (p.overallRating >= 88) score += 4;
    if (p.isCapped) score += 1.5;
    return { p, score };
  });
  scored.sort((a, b) => b.score - a.score);

  for (const item of scored) {
    if (selected.length >= maxRetentions) break;
    const cost = retentionCosts[selected.length] ?? retentionCosts[retentionCosts.length - 1] ?? 400;
    // Keep at least 42% of purse for the auction so AI competes strongly
    if (costSoFar + cost > totalPurse * 0.58) continue;
    // Retain only high-impact players (avoid blowing ₹18Cr on weak slot)
    const minRating = selected.length === 0 ? 78 : selected.length === 1 ? 80 : 81;
    if (item.p.overallRating < minRating) continue;
    selected.push(item.p.id);
    costSoFar += cost;
  }

  return selected;
}

export function computeAiMaxBid(
  team: AiTeamSnapshot,
  player: SimPlayer,
  market?: AuctionMarketContext,
): number {
  const squadCount = team.squad.length;
  if (squadCount >= team.maxSquadSize) return 0;

  const overseasCount = team.squad.filter((p) => p.isOverseas).length;
  if (player.isOverseas && overseasCount >= team.maxOverseas) return 0;

  const slotsNeeded = Math.max(0, team.minSquadSize - squadCount - 1);
  // Dynamic reserve: hold more per slot early in the auction, tighter in round 2 / late pool
  const reservePerSlot = market
    ? market.round >= 2 || market.remainingCount < 25
      ? 35
      : 55
    : 45;
  const reserve = slotsNeeded * reservePerSlot;
  const spendable = team.purseRemainingLakhs - reserve;
  if (spendable <= 0) return 0;

  const strategy = getFranchiseStrategy(team.franchiseCode, team.teamId);

  const batters = team.squad.filter((p) => p.role === 'batter');
  const bowlers = team.squad.filter((p) => p.role === 'bowler');
  const allRounders = team.squad.filter((p) => p.role === 'all_rounder');
  const keepers = team.squad.filter((p) => p.role === 'wicketkeeper');
  const pacers = team.squad.filter((p) => (p.role === 'bowler' || p.role === 'all_rounder') && !isSpinBowler(p.bowlingStyle));
  const spinners = team.squad.filter((p) => (p.role === 'bowler' || p.role === 'all_rounder') && isSpinBowler(p.bowlingStyle));
  const indianCore = team.squad.filter((p) => !p.isOverseas);

  // Target ideal IPL squad composition (scales with minSquadSize)
  const targetBatters = 5;
  const targetKeepers = 2;
  const targetAllRounders = 4;
  const targetBowlers = 6;
  const targetPacers = 4;
  const targetSpinners = 2;

  // Exponential star-value curve (Lakhs) matching real IPL auction inflation
  const r = player.overallRating;
  let value = 35;
  if (r >= 93) value = 2100;
  else if (r >= 91) value = 1750;
  else if (r >= 89) value = 1350;
  else if (r >= 87) value = 980;
  else if (r >= 85) value = 700;
  else if (r >= 83) value = 480;
  else if (r >= 80) value = 280;
  else if (r >= 77) value = 160;
  else if (r >= 74) value = 90;
  else value = 50;

  // Multi-factor strategic multiplier
  let mult = 1.0;

  // 1. Positional need & saturation penalty
  if (player.role === 'wicketkeeper') {
    if (keepers.length === 0) mult += 0.42;
    else if (keepers.length === 1 && keepers[0].overallRating < 80 && r >= 82) mult += 0.24;
    else if (keepers.length >= targetKeepers) mult -= 0.38;
  } else if (player.role === 'bowler') {
    if (bowlers.length < 3) mult += 0.34;
    else if (bowlers.length < targetBowlers) mult += 0.12;
    else if (bowlers.length >= targetBowlers + 2) mult -= 0.32;
  } else if (player.role === 'all_rounder') {
    mult += strategy.allRounderBias;
    if (allRounders.length < 2) mult += 0.28;
    else if (allRounders.length < targetAllRounders) mult += 0.1;
    else if (allRounders.length >= targetAllRounders + 2) mult -= 0.25;
  } else {
    if (batters.length < 3) mult += 0.28;
    else if (batters.length < targetBatters) mult += 0.1;
    else if (batters.length >= targetBatters + 2) mult -= 0.3;
  }

  // 2. Pace vs Spin balance
  const playerIsSpin = isSpinBowler(player.bowlingStyle);
  if (player.role === 'bowler' || player.role === 'all_rounder') {
    if (playerIsSpin) {
      mult += strategy.spinBias;
      if (spinners.length === 0) mult += 0.26;
      else if (spinners.length < targetSpinners) mult += 0.1;
      else if (spinners.length >= 4) mult -= 0.2;
    } else {
      mult += strategy.paceBias;
      if (pacers.length < 2) mult += 0.24;
      else if (pacers.length < targetPacers) mult += 0.1;
      else if (pacers.length >= 6) mult -= 0.18;
    }
  }

  // 3. Upgrade bonus (does this player instantly improve our starting XI?)
  const sameRoleBest = team.squad
    .filter((p) => p.role === player.role)
    .sort((a, b) => b.overallRating - a.overallRating);
  const weakSpot = sameRoleBest.length < 2 || r > (sameRoleBest[0]?.overallRating ?? 0) + 2;
  if (weakSpot && r >= 82) mult += 0.16;

  // 4. Indian vs Overseas slot management
  if (!player.isOverseas) {
    mult += strategy.indianBias;
    if (indianCore.length < Math.max(8, team.minSquadSize - team.maxOverseas)) {
      mult += 0.12;
    }
    if (player.isCapped) mult += strategy.experienceBias * 0.5;
  } else {
    const overseasSlotsLeft = team.maxOverseas - overseasCount;
    // Be selective with final 2 overseas slots — only spend big on true impact players
    if (overseasSlotsLeft <= 2 && r < 82) mult -= 0.3;
    if (overseasSlotsLeft === 1 && r < 85) mult -= 0.25;
  }

  // 5. Star aggression
  if (r >= 86) {
    mult *= strategy.starAggression;
  }

  // 6. Live market scarcity awareness
  if (market) {
    const roleLeft = market.remainingByRole[player.role as keyof AuctionMarketContext['remainingByRole']] ?? 10;
    if (roleLeft <= 2 && ((player.role === 'wicketkeeper' && keepers.length === 0) || (player.role === 'bowler' && bowlers.length < 4))) {
      mult += 0.28; // Last good option on the board — fight for it!
    } else if (roleLeft >= 10 && r < 84) {
      mult -= 0.1; // Plenty of alternatives left, stay patient
    }
    if (playerIsSpin && market.remainingSpinners <= 2 && spinners.length < 2) {
      mult += 0.18;
    }
    if (!playerIsSpin && (player.role === 'bowler' || player.role === 'all_rounder') && market.remainingPacers <= 3 && pacers.length < 3) {
      mult += 0.18;
    }
    if (r >= 85 && market.remainingStars <= 3 && team.squad.filter((p) => p.overallRating >= 85).length < 2) {
      mult += 0.2;
    }
    // Round 2 bargain hunting
    if (market.round >= 2) {
      mult *= 0.85;
    }
  }

  // 7. Purse pacing relative to remaining squad build
  const totalSlotsToFill = Math.max(1, team.minSquadSize - squadCount);
  const avgBudgetPerSlot = spendable / totalSlotsToFill;
  const paceFactor = r >= 88 ? 0.54 : r >= 84 ? 0.42 : r >= 79 ? 0.28 : 0.16;
  const hardShareCap = Math.max(avgBudgetPerSlot * 1.65, team.purseRemainingLakhs * paceFactor);
  // Don't blow >55% of remaining purse on one player if still needing >6 players
  const safetyCap = totalSlotsToFill >= 7 ? Math.round(team.purseRemainingLakhs * 0.44) : Math.round(team.purseRemainingLakhs * 0.58);

  // Subtle deterministic variation per team-player pair so bidding feels organic
  const jitterSeed = (team.teamId * 37 + player.id * 19) % 17;
  const jitter = (0.92 + jitterSeed / 100) / Math.max(0.85, strategy.bargainDiscipline * 0.96);

  const rawMax = Math.round(value * Math.max(0.35, mult) * jitter);
  const cap = Math.min(spendable, Math.round(hardShareCap), safetyCap);
  return Math.max(0, Math.min(cap, rawMax));
}

export function aiShouldBid(
  team: AiTeamSnapshot,
  player: SimPlayer,
  currentBidLakhs: number,
  currentBidderTeamId: number | null,
  basePriceLakhs: number,
  market?: AuctionMarketContext,
): { bid: number; utility: number } | null {
  if (currentBidderTeamId === team.teamId) return null;
  const nextBid =
    currentBidderTeamId === null
      ? basePriceLakhs
      : currentBidLakhs + nextBidIncrementLakhs(currentBidLakhs);
  if (nextBid > team.purseRemainingLakhs) return null;

  const maxBid = computeAiMaxBid(team, player, market);
  if (nextBid <= maxBid) {
    // Utility = how much surplus value remains + desperation bonus for critical squad needs
    const valueMargin = (maxBid - nextBid) / Math.max(100, nextBid);
    const needBonus = team.squad.length < team.minSquadSize ? (team.minSquadSize - team.squad.length) * 0.08 : 0;
    const wkBonus = player.role === 'wicketkeeper' && !team.squad.some((p) => p.role === 'wicketkeeper') ? 0.6 : 0;
    return { bid: nextBid, utility: valueMargin + needBonus + wkBonus };
  }

  // If AI is under minSquadSize and lot is still unbid at base price, step up cleanly to stay compliant
  if (
    team.squad.length < team.minSquadSize &&
    currentBidderTeamId === null &&
    (!player.isOverseas || team.squad.filter((p) => p.isOverseas).length < team.maxOverseas)
  ) {
    return { bid: basePriceLakhs, utility: 0.05 + (team.minSquadSize - team.squad.length) * 0.05 };
  }
  return null;
}

export function selectAiPlayingXi(squad: SimPlayer[]): {
  playingXiIds: number[];
  captainId: number;
  keeperId: number;
  impactPlayerId: number | null;
  impactPoolIds: number[];
} {
  // Enforce <= 4 overseas players, >= 1 keeper, >= 5 bowlers/all-rounders
  const chosen: SimPlayer[] = [];
  let overseasUsed = 0;

  const canAdd = (p: SimPlayer) => {
    if (chosen.some((c) => c.id === p.id)) return false;
    if (p.isOverseas && overseasUsed >= 4) return false;
    return true;
  };
  const add = (p: SimPlayer) => {
    chosen.push(p);
    if (p.isOverseas) overseasUsed++;
  };

  // 1. Best wicketkeeper
  const keepers = squad.filter((p) => p.role === 'wicketkeeper').sort((a, b) => b.overallRating - a.overallRating);
  if (keepers[0] && canAdd(keepers[0])) add(keepers[0]);

  // 2. Top 3 batters
  const batters = squad.filter((p) => p.role === 'batter').sort((a, b) => b.battingRating - a.battingRating);
  for (const b of batters) {
    if (chosen.filter((c) => c.role === 'batter' || c.role === 'wicketkeeper').length >= 4) break;
    if (canAdd(b)) add(b);
  }

  // 3. Top 3 bowlers
  const bowlers = squad.filter((p) => p.role === 'bowler').sort((a, b) => b.bowlingRating - a.bowlingRating);
  for (const b of bowlers) {
    if (chosen.filter((c) => c.role === 'bowler').length >= 3) break;
    if (canAdd(b)) add(b);
  }

  // 4. Top 2 all-rounders
  const allRounders = squad.filter((p) => p.role === 'all_rounder').sort((a, b) => b.overallRating - a.overallRating);
  for (const ar of allRounders) {
    if (chosen.filter((c) => c.role === 'all_rounder').length >= 2) break;
    if (canAdd(ar)) add(ar);
  }

  // 5. Fill remaining slots up to 11 with best available eligible players
  const byOverall = [...squad].sort((a, b) => b.overallRating - a.overallRating);
  for (const p of byOverall) {
    if (chosen.length >= 11) break;
    if (canAdd(p)) add(p);
  }

  // Safety fallback if somehow fewer than 11 (e.g. heavy overseas skew)
  if (chosen.length < 11) {
    for (const p of byOverall) {
      if (chosen.length >= 11) break;
      if (!chosen.some((c) => c.id === p.id)) chosen.push(p);
    }
  }

  // Arrange sensible batting order (openers -> middle order -> finishers -> tail)
  const sortedBatOrder = [...chosen].sort((a, b) => {
    const scoreA = a.role === 'bowler' ? a.battingRating - 40 : a.battingRating;
    const scoreB = b.role === 'bowler' ? b.battingRating - 40 : b.battingRating;
    return scoreB - scoreA;
  });

  const captain = [...chosen].sort((a, b) => b.overallRating - a.overallRating)[0];
  const keeper = chosen.find((p) => p.role === 'wicketkeeper') ?? chosen[0];
  const bench = byOverall.filter((p) => !chosen.some((c) => c.id === p.id));
  const impact = bench[0] ?? null;

  return {
    playingXiIds: sortedBatOrder.map((p) => p.id),
    captainId: captain.id,
    keeperId: keeper.id,
    impactPlayerId: impact?.id ?? null,
    impactPoolIds: bench.slice(0, 5).map((p) => p.id),
  };
}

export function chooseAiTossDecision(pitchType: string, dewFactor: number): 'bat' | 'bowl' {
  if (dewFactor >= 0.4) return 'bowl';
  if (pitchType === 'batting') return 'bowl';
  return 'bat';
}

export function chooseAiNextBatter(eligible: SimPlayer[], oversLeft: number): number {
  const sorted = [...eligible].sort((a, b) => {
    const aBoost = oversLeft < 4 && a.battingRating > 78 ? 6 : 0;
    const bBoost = oversLeft < 4 && b.battingRating > 78 ? 6 : 0;
    return (b.battingRating + bBoost) - (a.battingRating + aBoost);
  });
  return sorted[0].id;
}

export function chooseAiNextBowler(
  bowlingXi: SimPlayer[],
  bowlerBallsMap: Record<string, number>,
  lastBowlerId: number | null,
  oversLimit: number,
  pitchType: string,
  currentOver: number,
  isSuperOver = false,
): number {
  const limitBalls = maxOversPerBowler(oversLimit, isSuperOver) * 6;
  const eligible = bowlingXi.filter((p) => {
    const bowled = bowlerBallsMap[String(p.id)] ?? 0;
    if (bowled >= limitBalls) return false;
    if (!isSuperOver && p.id === lastBowlerId) return false;
    return true;
  });

  const pool = eligible.length > 0 ? eligible : bowlingXi.filter((p) => (bowlerBallsMap[String(p.id)] ?? 0) < limitBalls);
  const candidates = pool.length > 0 ? pool : bowlingXi;

  const isDeath = currentOver >= oversLimit - 4;
  const scored = candidates.map((p) => {
    let score = p.bowlingRating;
    if (p.role === 'bowler') score += 8;
    if (p.role === 'all_rounder') score += 4;
    if (pitchType === 'spin' && isSpinBowler(p.bowlingStyle) && !isDeath) score += 8;
    if (isDeath && !isSpinBowler(p.bowlingStyle)) score += 6;
    const bowled = bowlerBallsMap[String(p.id)] ?? 0;
    // Slight preference to give strike bowlers their quota
    if (p.bowlingRating >= 86 && bowled < limitBalls) score += 4;
    return { p, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].p.id;
}

export function chooseAiOpeners(battingXi: SimPlayer[]): [number, number] {
  const ranked = [...battingXi].sort((a, b) => {
    const bonusA = a.role === 'batter' || a.role === 'wicketkeeper' ? 6 : a.role === 'all_rounder' ? 2 : -15;
    const bonusB = b.role === 'batter' || b.role === 'wicketkeeper' ? 6 : b.role === 'all_rounder' ? 2 : -15;
    return b.battingRating + bonusB - (a.battingRating + bonusA);
  });
  const first = ranked[0]?.id ?? battingXi[0].id;
  const second = ranked[1]?.id ?? battingXi[1]?.id ?? first;
  return [first, second];
}

export function chooseAiFieldSetting(params: {
  currentOver: number;
  oversLimit: number;
  wickets: number;
  target: number | null;
  runs: number;
  legalBalls: number;
  pitchType: string;
  isSuperOver?: boolean;
}): { setting: FieldPreset; placement: FieldPlacement } {
  const { currentOver, oversLimit, wickets, target, runs, legalBalls, pitchType, isSuperOver = false } = params;
  const ppOvers = getPowerplayOversLimit(oversLimit);
  const inPP = isSuperOver || currentOver < ppOvers;
  const inDeath = !isSuperOver && currentOver >= Math.max(ppOvers, oversLimit - 4);
  const totalBalls = (isSuperOver ? 1 : oversLimit) * 6;
  const ballsLeft = Math.max(1, totalBalls - legalBalls);
  const rrr = target !== null ? ((Math.max(0, target - runs)) / ballsLeft) * 6 : 0;

  let setting: FieldPreset = 'balanced';
  if (inPP) {
    setting = wickets >= 2 || pitchType === 'bowling' ? 'attacking' : 'balanced';
  } else if (inDeath) {
    setting = target !== null && rrr > 11.5 ? 'defensive' : wickets >= 7 ? 'attacking' : 'defensive';
  } else {
    if (wickets >= 5 || (pitchType === 'spin' && rrr < 9)) setting = 'attacking';
    else if (target !== null && rrr > 10.5) setting = 'defensive';
    else setting = 'balanced';
  }

  return {
    setting,
    placement: buildFieldPreset(setting, currentOver, oversLimit, isSuperOver),
  };
}

export interface SquadNeedProfile {
  counts: {
    batter: number;
    bowler: number;
    all_rounder: number;
    wicketkeeper: number;
    pacers: number;
    spinners: number;
    overseas: number;
    indian: number;
  };
  roleNeeds: Record<string, number>; // > 0 means needed, < 0 means surplus
  bestXiScore: number;
}

export function evaluateSquadBalance(squad: SimPlayer[]): SquadNeedProfile {
  const batters = squad.filter((p) => p.role === 'batter');
  const bowlers = squad.filter((p) => p.role === 'bowler');
  const allRounders = squad.filter((p) => p.role === 'all_rounder');
  const keepers = squad.filter((p) => p.role === 'wicketkeeper');
  const pacers = squad.filter((p) => (p.role === 'bowler' || p.role === 'all_rounder') && !isSpinBowler(p.bowlingStyle));
  const spinners = squad.filter((p) => (p.role === 'bowler' || p.role === 'all_rounder') && isSpinBowler(p.bowlingStyle));
  const overseas = squad.filter((p) => p.isOverseas);
  const indian = squad.filter((p) => !p.isOverseas);

  // Best-XI approximation respecting max 4 overseas
  const xi = selectAiPlayingXi(squad.length >= 1 ? squad : []).playingXiIds;
  const xiSet = new Set(xi);
  const xiPlayers = squad.filter((p) => xiSet.has(p.id));
  const xiBase = xiPlayers.reduce((sum, p) => sum + p.overallRating, 0);

  // Balance bonuses/penalties for realistic IPL squad construction
  let balanceScore = 0;
  const xiKeepers = xiPlayers.filter((p) => p.role === 'wicketkeeper').length;
  const xiBowlingOpts = xiPlayers.filter((p) => p.role === 'bowler' || p.role === 'all_rounder').length;
  const xiPacers = xiPlayers.filter((p) => (p.role === 'bowler' || p.role === 'all_rounder') && !isSpinBowler(p.bowlingStyle)).length;
  const xiSpinners = xiPlayers.filter((p) => (p.role === 'bowler' || p.role === 'all_rounder') && isSpinBowler(p.bowlingStyle)).length;
  const xiOverseas = xiPlayers.filter((p) => p.isOverseas).length;

  if (xiKeepers === 0) balanceScore -= 14;
  if (xiBowlingOpts < 5) balanceScore -= (5 - xiBowlingOpts) * 9;
  if (xiPacers < 2) balanceScore -= (2 - xiPacers) * 5;
  if (xiSpinners < 1) balanceScore -= 4;
  if (xiOverseas > 4) balanceScore -= (xiOverseas - 4) * 8;

  // Squad depth cushion (protecting specialist backups)
  if (keepers.length === 0) balanceScore -= 10;
  else if (keepers.length === 1) balanceScore -= 2;
  if (bowlers.length < 4) balanceScore -= (4 - bowlers.length) * 3;
  if (allRounders.length >= 3) balanceScore += 3;

  // Positive = need, Negative = surplus
  const roleNeeds: Record<string, number> = {
    wicketkeeper: keepers.length === 0 ? 3 : keepers.length === 1 ? 1.2 : keepers.length >= 3 ? -2 : -0.4,
    bowler: bowlers.length < 4 ? 2.5 : bowlers.length < 5 ? 1.0 : bowlers.length >= 8 ? -2 : -0.3,
    all_rounder: allRounders.length < 2 ? 2.2 : allRounders.length < 3 ? 0.8 : allRounders.length >= 6 ? -1.8 : 0,
    batter: batters.length < 4 ? 2.0 : batters.length < 5 ? 0.6 : batters.length >= 7 ? -2 : -0.3,
  };

  return {
    counts: {
      batter: batters.length,
      bowler: bowlers.length,
      all_rounder: allRounders.length,
      wicketkeeper: keepers.length,
      pacers: pacers.length,
      spinners: spinners.length,
      overseas: overseas.length,
      indian: indian.length,
    },
    roleNeeds,
    bestXiScore: xiBase + balanceScore,
  };
}

export function evaluateAiTrade(params: {
  receivingSquad: SimPlayer[];
  receivingPurseLakhs: number;
  givingPlayers: SimPlayer[];
  receivingPlayers: SimPlayer[];
  cashReceivedLakhs: number; // positive means receiving team gets cash
  maxOverseas: number;
  minSquadSize: number;
  maxSquadSize: number;
}): { accepted: boolean; reason: string; score: number } {
  const {
    receivingSquad,
    receivingPurseLakhs,
    givingPlayers,
    receivingPlayers,
    cashReceivedLakhs,
    maxOverseas,
    minSquadSize,
    maxSquadSize,
  } = params;

  const newSquadSize = receivingSquad.length - givingPlayers.length + receivingPlayers.length;
  if (newSquadSize < minSquadSize) {
    return { accepted: false, reason: `Would drop squad below minimum size (${minSquadSize}).`, score: -999 };
  }
  if (newSquadSize > maxSquadSize) {
    return { accepted: false, reason: `Would exceed maximum squad size (${maxSquadSize}).`, score: -999 };
  }
  const currentOs = receivingSquad.filter((p) => p.isOverseas).length;
  const newOs =
    currentOs -
    givingPlayers.filter((p) => p.isOverseas).length +
    receivingPlayers.filter((p) => p.isOverseas).length;
  if (newOs > maxOverseas) {
    return { accepted: false, reason: `Would exceed overseas player cap (${maxOverseas}).`, score: -999 };
  }
  if (receivingPurseLakhs + cashReceivedLakhs < 0) {
    return { accepted: false, reason: 'Insufficient purse remaining to cover cash adjustment.', score: -999 };
  }

  // Evaluate true Best-XI + squad balance BEFORE vs AFTER trade
  const givingIds = new Set(givingPlayers.map((p) => p.id));
  const afterSquad = [
    ...receivingSquad.filter((p) => !givingIds.has(p.id)),
    ...receivingPlayers,
  ];
  const beforeProfile = evaluateSquadBalance(receivingSquad);
  const afterProfile = evaluateSquadBalance(afterSquad);
  const xiDelta = afterProfile.bestXiScore - beforeProfile.bestXiScore;

  // Individual asset valuation (so bench upgrades & Indian scarcity still matter!)
  const assetValue = (p: SimPlayer) => {
    let val = p.overallRating;
    if (p.overallRating >= 90) val += 7;
    else if (p.overallRating >= 86) val += 3.5;
    if (!p.isOverseas) val += 3;
    if (p.isCapped) val += 1;
    if (p.role === 'all_rounder') val += 2.2;
    if (p.role === 'wicketkeeper') val += 1.5;
    return val;
  };
  const assetDelta =
    receivingPlayers.reduce((s, p) => s + assetValue(p), 0) -
    givingPlayers.reduce((s, p) => s + assetValue(p), 0);

  // Cornerstone protection: resist trading top 2 players unless getting a star or big surplus
  const topTwoIds = new Set(
    [...receivingSquad]
      .sort((a, b) => b.overallRating - a.overallRating)
      .slice(0, 2)
      .map((p) => p.id),
  );
  const losingCornerstone = givingPlayers.some((p) => topTwoIds.has(p.id) && p.overallRating >= 85);
  const incomingStar = receivingPlayers.some((p) => p.overallRating >= 85);
  const cornerstonePenalty = losingCornerstone && !incomingStar ? 6.5 : losingCornerstone ? 2.0 : 0;

  // Sole wicketkeeper protection
  const losingOnlyKeeper =
    beforeProfile.counts.wicketkeeper === 1 &&
    givingPlayers.some((p) => p.role === 'wicketkeeper') &&
    !receivingPlayers.some((p) => p.role === 'wicketkeeper');
  const wkPenalty = losingOnlyKeeper ? 8 : 0;

  // Dynamic cash weighting based on purse tightness (cash matters more when purse is low!)
  const cashRate = receivingPurseLakhs < 400 ? 2.0 : receivingPurseLakhs < 1200 ? 1.5 : 1.15;
  const cashEffect = (cashReceivedLakhs / 100) * cashRate;

  const netScore = xiDelta * 0.55 + assetDelta * 0.45 + cashEffect - cornerstonePenalty - wkPenalty;

  if (netScore >= 0.4) {
    if (xiDelta >= 2) {
      return { accepted: true, reason: `Strategic win — boosts Best XI strength (+${xiDelta.toFixed(1)}) and squad balance.`, score: netScore };
    }
    if (receivingPlayers.some((p) => (beforeProfile.roleNeeds[p.role] ?? 0) >= 1)) {
      return { accepted: true, reason: `Accepts — addresses a key positional need while protecting squad value.`, score: netScore };
    }
    return { accepted: true, reason: `Fair value swap improving overall roster depth and balance.`, score: netScore };
  }

  if (losingOnlyKeeper) {
    return { accepted: false, reason: 'Declines — cannot part with the only specialist wicketkeeper without a replacement.', score: netScore };
  }
  if (losingCornerstone && !incomingStar) {
    return { accepted: false, reason: 'Declines — will not trade a franchise cornerstone without a star return or major cash premium.', score: netScore };
  }
  if (xiDelta <= -3) {
    return { accepted: false, reason: `Declines — weakens starting XI balance (${xiDelta.toFixed(1)} rating impact).`, score: netScore };
  }
  return { accepted: false, reason: 'Declines — offered value falls short of our squad need valuation.', score: netScore };
}
