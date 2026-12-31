export interface DbUser {
  id: number;
  uid: string;
  email: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  whatsappPhone?: string;
  ntfyTopic?: string;
  role: string;
  totalPlaySeconds?: number;
  lastActiveAt?: string;
}

export interface Franchise {
  id: number;
  code: string;
  name: string;
  shortName: string;
  city: string;
  homeVenue: string;
  primaryColor: string;
  secondaryColor: string;
  textColor: string;
}

export interface Player {
  id: number;
  name: string;
  country: string;
  isOverseas: boolean;
  role: 'batter' | 'bowler' | 'all_rounder' | 'wicketkeeper';
  battingStyle: string;
  bowlingStyle: string;
  battingRating: number;
  bowlingRating: number;
  fieldingRating: number;
  overallRating: number;
  defaultFranchiseCode: string | null;
  seasonEligibility: string;
  basePriceLakhs: number;
  isCapped: boolean;
  historicalMatches: number;
  historicalRuns: number;
  historicalWickets: number;
  historicalSr: number;
  historicalEcon: number;
}

export interface Tournament {
  id: number;
  name: string;
  description: string;
  season: string;
  visibility: 'public' | 'private';
  inviteCode: string;
  creatorId: number;
  status: 'registration' | 'review' | 'retention' | 'auction' | 'league' | 'playoffs' | 'completed';
  squadMode: 'mega_auction' | 'official_squads';
  timezone: string;
  registrationDeadline: string | null;
  totalPurseLakhs: number;
  retentionEnabled: boolean;
  maxRetentions: number;
  retentionCostLakhs: number[];
  minSquadSize: number;
  maxSquadSize: number;
  maxOverseas: number;
  matchesPerOpponent: number;
  oversPerInnings: number;
  impactPlayerEnabled: boolean;
  aiFillEmptyTeams?: boolean;
  tradeWindowClosedByHost?: boolean;
  championTeamId: number | null;
  deleteRequest?: TournamentDeleteRequest | null;
  createdAt: string;
}

export interface TradeWindowState {
  open: boolean;
  reason: string;
  closedByHost: boolean;
  leagueMatchesStarted: boolean;
  startedMatchesCount: number;
  playoffsStarted?: boolean;
  playoffMatchesCount?: number;
}

export interface TournamentDeleteRequest {
  requestedByUserId: number;
  requestedByName: string;
  requestedAt: string;
  approvedUserIds: number[];
}

export interface TournamentTeam {
  id: number;
  tournamentId: number;
  franchiseId: number;
  ownerUserId: number | null;
  isAi: boolean;
  aiTakeoverActive: boolean;
  purseRemainingLakhs: number;
  retentionConfirmed: boolean;
  captainPlayerId: number | null;
  keeperPlayerId: number | null;
  played: number;
  won: number;
  lost: number;
  tied: number;
  noResult: number;
  points: number;
  runsFor: number;
  ballsFacedFor: number;
  runsAgainst: number;
  ballsBowledAgainst: number;
  nrr: number;
}

export interface TeamWithFranchise {
  team: TournamentTeam;
  franchise: Franchise;
  owner?: {
    id: number;
    displayName: string;
    username: string;
    avatarUrl: string | null;
  } | null;
}

export interface SquadPlayerEntry {
  squad: {
    id: number;
    tournamentId: number;
    teamId: number;
    playerId: number;
    acquisitionType: string;
    priceLakhs: number;
  };
  player: Player;
}

export interface MatchRow {
  id: number;
  tournamentId: number;
  matchNumber: number;
  stage: 'league' | 'qualifier1' | 'eliminator' | 'qualifier2' | 'final';
  homeTeamId: number | null;
  awayTeamId: number | null;
  venue: string;
  pitchType: string;
  weather: string;
  dewFactor: number;
  scheduledAt: string;
  status: 'scheduled' | 'lobby' | 'toss' | 'in_progress' | 'completed';
  oversLimit: number;
  homeReady: boolean;
  awayReady: boolean;
  homeXiConfirmed: boolean;
  awayXiConfirmed: boolean;
  tossWinnerTeamId: number | null;
  tossDecision: 'bat' | 'bowl' | null;
  liveState: MatchLiveState | null;
  winnerTeamId: number | null;
  resultSummary: string | null;
  playerOfMatchId: number | null;
  homeScoreText: string | null;
  awayScoreText: string | null;
}

export interface MatchLiveState {
  inningsNumber: number;
  battingTeamId: number;
  bowlingTeamId: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  strikerId: number | null;
  nonStrikerId: number | null;
  currentBowlerId: number | null;
  lastBowlerId: number | null;
  freeHit: boolean;
  fieldSetting: 'attacking' | 'balanced' | 'defensive';
  fieldPlacement?: {
    preset: 'attacking' | 'balanced' | 'defensive';
    slots: Array<{ id: string; label: string; ring: 'in' | 'out'; angleDeg: number }>;
  };
  autoSimTeams?: Record<string, boolean>;
  impactUsedByTeam?: Record<string, number | null>;
  impactOutByTeam?: Record<string, number | null>;
  dismissedIds: number[];
  usedBatterIds: number[];
  bowlerBallsMap: Record<string, number>;
  battingStats: Record<
    string,
    { runs: number; balls: number; fours: number; sixes: number; out: boolean; dismissal: string; position: number }
  >;
  bowlingStats: Record<
    string,
    { balls: number; runs: number; wickets: number; wides: number; noBalls: number; maidens: number; overRunsStart: number }
  >;
  currentOverBalls: string[];
  inningsHistory: Array<{
    inningsNumber: number;
    battingTeamId: number;
    bowlingTeamId: number;
    runs: number;
    wickets: number;
    legalBalls: number;
    extras: { wides: number; noBalls: number; byes: number; legByes: number };
    allOut: boolean;
    completed: boolean;
  }>;
  pendingDecision: {
    type: 'toss_decision' | 'openers' | 'batter' | 'bowler';
    teamId: number;
    eligiblePlayerIds?: number[];
    deadlineAt: string;
    reason?: string;
  } | null;
  skipRequest: {
    requestedByTeamId: number;
    requestedByUserId: number;
    mode: 'over' | 'innings';
    createdAt: string;
  } | null;
  lastEventText: string;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
}

export interface MatchDelivery {
  id: number;
  inningsNumber: number;
  overNumber: number;
  ballInOver: number;
  sequenceNumber: number;
  runsBatter: number;
  extras: number;
  extraType: string | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  isFreeHit: boolean;
  scoreAfter: string;
  commentary: string;
  batterId: number;
  bowlerId: number;
}

export interface MatchH2hSplit {
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dots: number;
  wickets: number;
  sr: number;
  dotPct: number;
  avg: number | null;
  recentBalls: string[];
}

export interface MatchHeadToHeadEntry {
  batterId: number;
  bowlerId: number;
  isStriker: boolean;
  phaseLabel: string;
  styleTag: string;
  batterEdgePct: number;
  verdict: string;
  insight: string;
  today: MatchH2hSplit;
  tournament: MatchH2hSplit & { matchesFaced: number };
  batterForm: {
    tournamentRuns: number;
    tournamentBalls: number;
    tournamentSr: number;
    tournamentMatches: number;
    careerRuns: number;
    careerSr: number;
  };
  bowlerForm: {
    tournamentWickets: number;
    tournamentBalls: number;
    tournamentEcon: number;
    tournamentMatches: number;
    careerWickets: number;
    careerEcon: number;
  };
}

export interface AuctionSnapshot {
  state: {
    id: number;
    tournamentId: number;
    status: string;
    round: number;
    currentIndex: number;
    currentPlayerId: number | null;
    currentBidLakhs: number;
    currentBidderTeamId: number | null;
    passedTeamIds: number[];
    timerEndsAt: string | null;
    soldCount: number;
    unsoldPlayerIds: number[];
    version: number;
  };
  currentPlayer: Player | null;
  currentBlock?: string | null;
  blockSummary?: Array<{ name: string; count: number }>;
  poolScope?: 'human_only_released' | 'full_pool';
  participatingFranchiseCodes?: string[];
  autoAiProxyTeamIds?: number[];
  takeoverReminders?: TakeoverReminderState[];
  onlineHumanCount?: number;
  requiredOnlineCount?: number;
  waitingForOnlineOwners?: boolean;
  awaitingCreator?: boolean;
  pausedReason?: string | null;
  recentBids: Array<{
    id: number;
    playerId: number;
    teamId: number;
    bidLakhs: number;
    eventType: string;
    round: number;
    playerName: string;
    createdAt: string;
  }>;
  currentLotContenders?: Array<{
    teamId: number;
    highestBidLakhs: number;
    bidCount: number;
    lastEvent: string;
    isLeading: boolean;
    hasPassed: boolean;
  }>;
  currentLotBids?: Array<{
    id: number;
    teamId: number;
    bidLakhs: number;
    eventType: string;
    createdAt: string;
  }>;
  squadCounts: Array<{
    teamId: number;
    count: number;
    overseasCount: number;
    keepersCount: number;
    battersCount?: number;
    pacersCount?: number;
    spinnersCount?: number;
    allRoundersCount?: number;
  }>;
  nextBidLakhs: number;
  totalInPool: number;
  upcomingPlayers: Player[];
  unsoldPlayers: Player[];
  soldLots: Array<{
    id: number;
    playerId: number;
    teamId: number;
    bidLakhs: number;
    round: number;
    player: Player;
    createdAt: string;
    contenderTeamIds?: number[];
    contenderCount?: number;
  }>;
}

export interface TakeoverReminderState {
  key: string;
  tournamentId: number;
  teamId: number;
  ownerUserId: number | null;
  franchiseCode: string;
  phase: 'retention' | 'auction';
  status: 'warning' | 'ai_active';
  warnedAt: number;
  takeoverAt: number;
  whatsappStatus: 'sent_api' | 'manual_link' | 'no_phone';
  whatsappUrl: string;
  phoneMasked: string;
  emailStatus?: 'sent_api' | 'manual_link' | 'no_email';
  mailtoUrl?: string;
  emailMasked?: string;
  ntfyStatus?: 'sent_free' | 'not_configured' | 'failed';
  ntfyUrl?: string;
  channelsSent?: string[];
  message: string;
  provider?: string;
}

export interface PlayerTrade {
  id: number;
  tournamentId: number;
  fromTeamId: number;
  toTeamId: number;
  offeredPlayers: Player[];
  requestedPlayers: Player[];
  cashDiffLakhs: number;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  initiatedBy: 'human' | 'ai';
  message: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ChampionshipAwards {
  orangeCap: {
    playerId: number;
    playerName: string;
    franchiseCode: string;
    matches: number;
    runs: number;
    ballsFaced: number;
    strikeRate: number;
    sixes: number;
  } | null;
  purpleCap: {
    playerId: number;
    playerName: string;
    franchiseCode: string;
    matches: number;
    wickets: number;
    ballsBowled: number;
    runsConceded: number;
    economy: number;
  } | null;
  bestStrikeRate: {
    playerId: number;
    playerName: string;
    franchiseCode: string;
    matches: number;
    runs: number;
    ballsFaced: number;
    strikeRate: number;
    sixes: number;
  } | null;
  bestEconomy: {
    playerId: number;
    playerName: string;
    franchiseCode: string;
    matches: number;
    wickets: number;
    ballsBowled: number;
    runsConceded: number;
    economy: number;
  } | null;
  playerOfTheTournament?: {
    playerId: number;
    playerName: string;
    role?: string;
    franchiseCode: string;
    matches: number;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    wickets: number;
    ballsBowled: number;
    runsConceded: number;
    economy: number;
    mvpPoints: number;
  } | null;
}
