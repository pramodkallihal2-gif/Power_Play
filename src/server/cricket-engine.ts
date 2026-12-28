import crypto from 'crypto';
import type { MatchLiveState } from '../db/schema.ts';

export interface SimPlayer {
  id: number;
  name: string;
  country: string;
  isOverseas: boolean;
  isCapped?: boolean;
  role: string;
  battingStyle: string;
  bowlingStyle: string;
  battingRating: number;
  bowlingRating: number;
  fieldingRating: number;
  overallRating: number;
}

export interface MatchConditions {
  venue: string;
  pitchType: string; // 'batting' | 'balanced' | 'bowling' | 'spin'
  weather: string; // 'clear' | 'humid' | 'dew' | 'overcast'
  dewFactor: number;
  oversLimit: number;
  inningsNumber: number;
}

export interface DeliveryOutcome {
  runsBatter: number;
  extras: number;
  extraType: 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped' | null;
  dismissedRole: 'striker' | 'non_striker' | null;
  newRngState: number;
  commentary: string;
  ballTag: string;
}

export function hashSeedToUint32(seed: string): number {
  const hash = crypto.createHash('sha256').update(seed).digest();
  return hash.readUInt32BE(0) || 0x12345678;
}

// Mulberry32 deterministic PRNG so every match is reproducible from its server seed
export function nextRand(state: number): { value: number; nextState: number } {
  let t = (state + 0x6d2b79f5) >>> 0;
  const nextState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState };
}

export function isSpinBowler(bowlingStyle: string): boolean {
  const s = bowlingStyle.toLowerCase();
  return s.includes('spin') || s.includes('offbreak') || s.includes('legbreak') || s.includes('orthodox');
}

export function maxOversPerBowler(oversLimit: number, isSuperOver = false): number {
  if (isSuperOver) return 1;
  return Math.max(1, Math.ceil(oversLimit / 5));
}

export function powerplayOvers(oversLimit: number): number {
  if (oversLimit <= 5) return 2;
  if (oversLimit <= 10) return 3;
  return 6;
}

export function createInitialInningsState(params: {
  inningsNumber: number;
  battingTeamId: number;
  bowlingTeamId: number;
  battingOrder: number[];
  bowlerId: number | null;
  target: number | null;
  rngState: number;
  previousHistory?: MatchLiveState['inningsHistory'];
  previousBattingOrders?: Record<string, number[]>;
  impactUsedByTeam?: Record<string, number | null>;
  superOverRound?: number;
}): MatchLiveState {
  const strikerId = params.battingOrder[0] ?? null;
  const nonStrikerId = params.battingOrder[1] ?? null;
  const battingStats: MatchLiveState['battingStats'] = {};
  if (strikerId !== null) {
    battingStats[String(strikerId)] = { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: 1 };
  }
  if (nonStrikerId !== null) {
    battingStats[String(nonStrikerId)] = { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out', position: 2 };
  }

  const bowlingStats: MatchLiveState['bowlingStats'] = {};
  if (params.bowlerId !== null) {
    bowlingStats[String(params.bowlerId)] = {
      balls: 0,
      runs: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
      maidens: 0,
      overRunsStart: 0,
    };
  }

  const orders = { ...(params.previousBattingOrders ?? {}) };
  orders[String(params.battingTeamId)] = params.battingOrder;

  return {
    inningsNumber: params.inningsNumber,
    battingTeamId: params.battingTeamId,
    bowlingTeamId: params.bowlingTeamId,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target: params.target,
    strikerId,
    nonStrikerId,
    currentBowlerId: params.bowlerId,
    lastBowlerId: null,
    freeHit: false,
    fieldSetting: 'balanced',
    dismissedIds: [],
    usedBatterIds: [strikerId, nonStrikerId].filter((x): x is number => x !== null),
    bowlerBallsMap: {},
    battingStats,
    bowlingStats,
    impactUsedByTeam: params.impactUsedByTeam ?? {},
    currentOverBalls: [],
    inningsHistory: params.previousHistory ?? [],
    pendingDecision: null,
    skipRequest: null,
    lastEventText: 'Players are taking the field.',
    rngState: params.rngState,
    superOverRound: params.superOverRound ?? 0,
    battingOrderByTeam: orders,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
  };
}

export function simulateDelivery(params: {
  state: MatchLiveState;
  striker: SimPlayer;
  nonStriker: SimPlayer;
  bowler: SimPlayer;
  conditions: MatchConditions;
}): DeliveryOutcome {
  const { state, striker, bowler, conditions } = params;
  let rng = state.rngState;
  const r = () => {
    const out = nextRand(rng);
    rng = out.nextState;
    return out.value;
  };

  const isSuperOver = state.inningsNumber >= 3;
  const effectiveOversLimit = isSuperOver ? 1 : conditions.oversLimit;
  const totalBalls = effectiveOversLimit * 6;
  const currentOver = Math.floor(state.legalBalls / 6);
  const ppOvers = isSuperOver ? 1 : powerplayOvers(effectiveOversLimit);
  const inPowerplay = currentOver < ppOvers;
  const inDeath = !isSuperOver && currentOver >= Math.max(ppOvers, effectiveOversLimit - 4);
  const wicketsLeft = (isSuperOver ? 2 : 10) - state.wickets;
  const ballsRemaining = Math.max(1, totalBalls - state.legalBalls);

  // Required run rate pressure for 2nd innings / Super Over chase
  let rrrPressure = 0;
  if (state.target !== null) {
    const runsNeeded = Math.max(0, state.target - state.runs);
    const rrr = (runsNeeded / ballsRemaining) * 6;
    if (rrr > 12) rrrPressure = 0.25;
    else if (rrr > 9.5) rrrPressure = 0.12;
    else if (rrr < 6.5) rrrPressure = -0.1;
  }

  // Skill differential: batting vs bowling
  const bowlerIsSpin = isSpinBowler(bowler.bowlingStyle);
  let pitchBatBonus = 0;
  let pitchWicketMod = 0;
  if (conditions.pitchType === 'batting') {
    pitchBatBonus = 0.08;
    pitchWicketMod = -0.012;
  } else if (conditions.pitchType === 'bowling') {
    pitchBatBonus = -0.07;
    pitchWicketMod = 0.015;
  } else if (conditions.pitchType === 'spin') {
    pitchBatBonus = bowlerIsSpin ? -0.09 : 0.02;
    pitchWicketMod = bowlerIsSpin ? 0.018 : -0.005;
  }

  // Dew hurts bowlers in 2nd innings
  const dewEffect = state.inningsNumber === 2 ? conditions.dewFactor * 0.09 : 0;
  const weatherMod = conditions.weather === 'overcast' && !bowlerIsSpin ? -0.05 : 0;
  const skillEdge = (striker.battingRating - bowler.bowlingRating) / 110; // ~ -0.6 to +0.6

  // Field setting impact
  let fieldRunMod = 0;
  let fieldWicketMod = 0;
  if (state.fieldSetting === 'attacking') {
    fieldRunMod = 0.05;
    fieldWicketMod = 0.012;
  } else if (state.fieldSetting === 'defensive') {
    fieldRunMod = -0.06;
    fieldWicketMod = -0.01;
  }

  // Extras probability
  const wideProb = Math.max(0.018, 0.032 + dewEffect * 0.04 - (bowler.bowlingRating - 70) * 0.0005);
  const noBallProb = Math.max(0.004, 0.008 - (bowler.bowlingRating - 70) * 0.00015);
  const extraRoll = r();

  if (extraRoll < wideProb) {
    const extraRuns = r() < 0.06 ? 2 : r() < 0.02 ? 5 : 1;
    const tag = extraRuns > 1 ? `${extraRuns}wd` : 'Wd';
    return {
      runsBatter: 0,
      extras: extraRuns,
      extraType: 'wide',
      totalRuns: extraRuns,
      isLegal: false,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: `${bowler.name} drifts down leg side — wide ball${extraRuns > 1 ? `, ${extraRuns} extras` : ''}.`,
      ballTag: tag,
    };
  }

  if (extraRoll < wideProb + noBallProb) {
    const batHitRoll = r();
    let runsBatter = 0;
    if (batHitRoll > 0.9) runsBatter = 6;
    else if (batHitRoll > 0.72) runsBatter = 4;
    else if (batHitRoll > 0.45) runsBatter = 1;
    else if (batHitRoll > 0.35) runsBatter = 2;
    const total = runsBatter + 1;
    return {
      runsBatter,
      extras: 1,
      extraType: 'no_ball',
      totalRuns: total,
      isLegal: false,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: `Overstepped! No-ball from ${bowler.name}${runsBatter > 0 ? ` and ${striker.name} punishes it for ${runsBatter}` : ''}. Free hit coming up!`,
      ballTag: runsBatter > 0 ? `${runsBatter}+nb` : 'Nb',
    };
  }

  // Legal delivery outcome distribution
  const battingPower = Math.max(
    -0.35,
    Math.min(0.45, skillEdge * 0.45 + pitchBatBonus + dewEffect + weatherMod + fieldRunMod + (inPowerplay ? 0.08 : 0) + (inDeath ? 0.14 : 0) + rrrPressure * 0.35 + (wicketsLeft >= 7 ? 0.04 : -0.05)),
  );

  // Base T20 probabilities calibrated to ~8.2–9.4 RPO and ~5–7 wickets/20 overs
  let pWicket = Math.max(
    0.015,
    Math.min(0.11, 0.044 - skillEdge * 0.032 + pitchWicketMod - dewEffect * 0.04 + fieldWicketMod + (inDeath ? 0.025 : 0) + Math.max(0, rrrPressure) * 0.08),
  );
  if (state.freeHit) pWicket = 0.004; // Only run-out possible on free hit

  let pDot = Math.max(0.14, Math.min(0.52, 0.34 - battingPower * 0.42 - (inDeath ? 0.06 : 0)));
  let pSix = Math.max(0.02, Math.min(0.16, 0.052 + battingPower * 0.16 + (inDeath ? 0.045 : 0) + (state.freeHit ? 0.06 : 0)));
  let pFour = Math.max(0.05, Math.min(0.24, 0.115 + battingPower * 0.18 + (inPowerplay ? 0.045 : 0) + (state.freeHit ? 0.05 : 0)));
  let pThree = 0.008;
  let pTwo = Math.max(0.04, 0.078 + (striker.fieldingRating - 75) * 0.001);
  let pLegBye = 0.016;
  let pBye = 0.005;

  const nonOneSum = pWicket + pDot + pSix + pFour + pThree + pTwo + pLegBye + pBye;
  let pOne = Math.max(0.12, 1 - nonOneSum);
  const norm = nonOneSum + pOne;

  const roll = r() * norm;
  let cursor = 0;

  // Wicket
  cursor += pWicket;
  if (roll < cursor) {
    let wicketType: DeliveryOutcome['wicketType'];
    let dismissedRole: DeliveryOutcome['dismissedRole'] = 'striker';
    if (state.freeHit) {
      wicketType = 'run_out';
      dismissedRole = r() < 0.5 ? 'striker' : 'non_striker';
    } else {
      const wt = r();
      if (wt < 0.48) wicketType = 'caught';
      else if (wt < 0.68) wicketType = 'bowled';
      else if (wt < 0.84) wicketType = 'lbw';
      else if (wt < 0.93 && bowlerIsSpin) wicketType = 'stumped';
      else {
        wicketType = 'run_out';
        dismissedRole = r() < 0.65 ? 'striker' : 'non_striker';
      }
    }

    const wicketTextMap: Record<NonNullable<DeliveryOutcome['wicketType']>, string> = {
      caught: `OUT! ${striker.name} goes big off ${bowler.name} and holes out cleanly in the deep!`,
      bowled: `TIMBER! ${bowler.name} crashes through ${striker.name}'s defense!`,
      lbw: `OUT! Trapped in front! ${bowler.name} beats ${striker.name} on the inside edge — LBW.`,
      stumped: `STUMPED! ${striker.name} charges down, misses the turn, and the keeper whips the bails off!`,
      run_out: `RUN OUT! Direct hit! Miscommunication between the wickets costs a crucial scalp.`,
    };

    return {
      runsBatter: 0,
      extras: 0,
      extraType: null,
      totalRuns: 0,
      isLegal: true,
      isWicket: true,
      wicketType,
      dismissedRole,
      newRngState: rng,
      commentary: wicketTextMap[wicketType],
      ballTag: 'W',
    };
  }

  // Six
  cursor += pSix;
  if (roll < cursor) {
    const msgs = [
      `SIX! ${striker.name} launches ${bowler.name} deep over long-on!`,
      `MASSIVE! ${striker.name} clears the ropes with effortless timing.`,
      `MAXIMUM! Right off the sweet spot — sails into the stands!`,
    ];
    return {
      runsBatter: 6,
      extras: 0,
      extraType: null,
      totalRuns: 6,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: msgs[Math.floor(r() * msgs.length)],
      ballTag: '6',
    };
  }

  // Four
  cursor += pFour;
  if (roll < cursor) {
    const msgs = [
      `FOUR! Crisp drive through the covers by ${striker.name}.`,
      `FOUR! Finds the gap past square leg — races away to the fence.`,
      `FOUR! Punished ruthlessly off ${bowler.name} through mid-wicket.`,
    ];
    return {
      runsBatter: 4,
      extras: 0,
      extraType: null,
      totalRuns: 4,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: msgs[Math.floor(r() * msgs.length)],
      ballTag: '4',
    };
  }

  // Three
  cursor += pThree;
  if (roll < cursor) {
    return {
      runsBatter: 3,
      extras: 0,
      extraType: null,
      totalRuns: 3,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: `Well placed into the deep gap — ${striker.name} hustles back for three runs.`,
      ballTag: '3',
    };
  }

  // Two
  cursor += pTwo;
  if (roll < cursor) {
    return {
      runsBatter: 2,
      extras: 0,
      extraType: null,
      totalRuns: 2,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: `Worked nicely past mid-wicket, quick running earns two runs for ${striker.name}.`,
      ballTag: '2',
    };
  }

  // Leg Bye
  cursor += pLegBye;
  if (roll < cursor) {
    const lbRuns = r() < 0.15 ? 4 : 1;
    return {
      runsBatter: 0,
      extras: lbRuns,
      extraType: 'leg_bye',
      totalRuns: lbRuns,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: `Deflects off the pad — ${lbRuns} leg bye${lbRuns > 1 ? 's' : ''}.`,
      ballTag: `${lbRuns}lb`,
    };
  }

  // Bye
  cursor += pBye;
  if (roll < cursor) {
    return {
      runsBatter: 0,
      extras: 1,
      extraType: 'bye',
      totalRuns: 1,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: `Beats the bat and the keeper fumbles — a bye stolen.`,
      ballTag: '1b',
    };
  }

  // Dot ball
  cursor += pDot;
  if (roll < cursor) {
    const msgs = [
      `Dot ball. Tight line and length from ${bowler.name}.`,
      `No run. ${striker.name} defends solidly back to the bowler.`,
      `Beaten! Sharp movement from ${bowler.name} beats the outside edge.`,
    ];
    return {
      runsBatter: 0,
      extras: 0,
      extraType: null,
      totalRuns: 0,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      dismissedRole: null,
      newRngState: rng,
      commentary: msgs[Math.floor(r() * msgs.length)],
      ballTag: '•',
    };
  }

  // Single
  return {
    runsBatter: 1,
    extras: 0,
    extraType: null,
    totalRuns: 1,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedRole: null,
    newRngState: rng,
    commentary: `${striker.name} rotates strike with a smart single off ${bowler.name}.`,
    ballTag: '1',
  };
}

export function computeNrr(
  runsFor: number,
  ballsFacedFor: number,
  runsAgainst: number,
  ballsBowledAgainst: number,
): number {
  const oversFor = ballsFacedFor > 0 ? ballsFacedFor / 6 : 0;
  const oversAgainst = ballsBowledAgainst > 0 ? ballsBowledAgainst / 6 : 0;
  if (oversFor === 0 || oversAgainst === 0) return 0;
  return Number(((runsFor / oversFor) - (runsAgainst / oversAgainst)).toFixed(3));
}
