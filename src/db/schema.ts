import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  real,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

export interface LivePendingDecision {
  type: 'toss_decision' | 'openers' | 'batter' | 'bowler';
  teamId: number;
  eligiblePlayerIds?: number[];
  deadlineAt: string;
  reason?: string;
}

export interface LiveSkipRequest {
  requestedByTeamId: number;
  requestedByUserId: number;
  mode: 'over' | 'innings';
  createdAt: string;
}

export interface TournamentDeleteRequest {
  requestedByUserId: number;
  requestedByName: string;
  requestedAt: string;
  approvedUserIds: number[];
}

export interface MatchInningsSnapshot {
  inningsNumber: number;
  battingTeamId: number;
  bowlingTeamId: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  allOut: boolean;
  completed: boolean;
}

export interface MatchLiveState {
  inningsNumber: number; // 1, 2, 3 (SO1), 4 (SO2)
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
  impactUsedByTeam: Record<string, number | null>;
  impactOutByTeam?: Record<string, number | null>;
  currentOverBalls: string[];
  inningsHistory: MatchInningsSnapshot[];
  pendingDecision: LivePendingDecision | null;
  skipRequest: LiveSkipRequest | null;
  lastEventText: string;
  rngState: number;
  superOverRound: number;
  battingOrderByTeam: Record<string, number[]>;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  username: text('username').notNull(),
  displayName: text('display_name').notNull(),
  avatarUrl: text('avatar_url'),
  bio: text('bio').notNull().default(''),
  whatsappPhone: text('whatsapp_phone').notNull().default(''),
  ntfyTopic: text('ntfy_topic').notNull().default(''),
  role: text('role').notNull().default('player'), // 'player' | 'admin'
  totalPlaySeconds: integer('total_play_seconds').notNull().default(0),
  lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const franchises = pgTable('franchises', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  shortName: text('short_name').notNull(),
  city: text('city').notNull(),
  homeVenue: text('home_venue').notNull(),
  primaryColor: text('primary_color').notNull(),
  secondaryColor: text('secondary_color').notNull(),
  textColor: text('text_color').notNull(),
});

export const players = pgTable(
  'players',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull().unique(),
    country: text('country').notNull(),
    isOverseas: boolean('is_overseas').notNull().default(false),
    role: text('role').notNull(), // 'batter' | 'bowler' | 'all_rounder' | 'wicketkeeper'
    battingStyle: text('batting_style').notNull(),
    bowlingStyle: text('bowling_style').notNull(),
    battingRating: integer('batting_rating').notNull(),
    bowlingRating: integer('bowling_rating').notNull(),
    fieldingRating: integer('fielding_rating').notNull(),
    overallRating: integer('overall_rating').notNull(),
    defaultFranchiseCode: text('default_franchise_code'),
    seasonEligibility: text('season_eligibility').notNull().default('2025'),
    basePriceLakhs: integer('base_price_lakhs').notNull().default(100),
    isCapped: boolean('is_capped').notNull().default(true),
    historicalMatches: integer('historical_matches').notNull().default(0),
    historicalRuns: integer('historical_runs').notNull().default(0),
    historicalWickets: integer('historical_wickets').notNull().default(0),
    historicalSr: real('historical_sr').notNull().default(0),
    historicalEcon: real('historical_econ').notNull().default(0),
  },
  (table) => [
    index('idx_players_role').on(table.role),
    index('idx_players_franchise').on(table.defaultFranchiseCode),
  ],
);

export const tournaments = pgTable(
  'tournaments',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    season: text('season').notNull().default('2025'),
    visibility: text('visibility').notNull().default('public'), // 'public' | 'private'
    inviteCode: text('invite_code').notNull().unique(),
    creatorId: integer('creator_id')
      .references(() => users.id)
      .notNull(),
    status: text('status').notNull().default('registration'), // 'registration' | 'review' | 'retention' | 'auction' | 'league' | 'playoffs' | 'completed'
    squadMode: text('squad_mode').notNull().default('mega_auction'), // 'mega_auction' | 'official_squads'
    timezone: text('timezone').notNull().default('Asia/Kolkata'),
    registrationDeadline: timestamp('registration_deadline'),
    totalPurseLakhs: integer('total_purse_lakhs').notNull().default(12000),
    retentionEnabled: boolean('retention_enabled').notNull().default(true),
    maxRetentions: integer('max_retentions').notNull().default(4),
    retentionCostLakhs: jsonb('retention_cost_lakhs').$type<number[]>().notNull().default([1800, 1400, 1100, 800, 400]),
    minSquadSize: integer('min_squad_size').notNull().default(14),
    maxSquadSize: integer('max_squad_size').notNull().default(20),
    maxOverseas: integer('max_overseas').notNull().default(8),
    matchesPerOpponent: integer('matches_per_opponent').notNull().default(1),
    oversPerInnings: integer('overs_per_innings').notNull().default(20),
    impactPlayerEnabled: boolean('impact_player_enabled').notNull().default(true),
    aiFillEmptyTeams: boolean('ai_fill_empty_teams').notNull().default(true),
    tradeWindowClosedByHost: boolean('trade_window_closed_by_host').notNull().default(false),
    decisionTimeoutSec: integer('decision_timeout_sec').notNull().default(45),
    championTeamId: integer('champion_team_id'),
    deleteRequest: jsonb('delete_request').$type<TournamentDeleteRequest | null>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_tournaments_status').on(table.status), index('idx_tournaments_visibility').on(table.visibility)],
);

export const tournamentTeams = pgTable(
  'tournament_teams',
  {
    id: serial('id').primaryKey(),
    tournamentId: integer('tournament_id')
      .references(() => tournaments.id, { onDelete: 'cascade' })
      .notNull(),
    franchiseId: integer('franchise_id')
      .references(() => franchises.id)
      .notNull(),
    ownerUserId: integer('owner_user_id').references(() => users.id),
    isAi: boolean('is_ai').notNull().default(true),
    aiTakeoverActive: boolean('ai_takeover_active').notNull().default(false),
    purseRemainingLakhs: integer('purse_remaining_lakhs').notNull().default(12000),
    retentionConfirmed: boolean('retention_confirmed').notNull().default(false),
    captainPlayerId: integer('captain_player_id').references(() => players.id),
    keeperPlayerId: integer('keeper_player_id').references(() => players.id),
    played: integer('played').notNull().default(0),
    won: integer('won').notNull().default(0),
    lost: integer('lost').notNull().default(0),
    tied: integer('tied').notNull().default(0),
    noResult: integer('no_result').notNull().default(0),
    points: integer('points').notNull().default(0),
    runsFor: integer('runs_for').notNull().default(0),
    ballsFacedFor: integer('balls_faced_for').notNull().default(0),
    runsAgainst: integer('runs_against').notNull().default(0),
    ballsBowledAgainst: integer('balls_bowled_against').notNull().default(0),
    nrr: real('nrr').notNull().default(0),
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_tournament_franchise').on(table.tournamentId, table.franchiseId),
    index('idx_tournament_teams_owner').on(table.ownerUserId),
  ],
);

export const tournamentInvitations = pgTable(
  'tournament_invitations',
  {
    id: serial('id').primaryKey(),
    tournamentId: integer('tournament_id')
      .references(() => tournaments.id, { onDelete: 'cascade' })
      .notNull(),
    invitedByUserId: integer('invited_by_user_id')
      .references(() => users.id)
      .notNull(),
    invitedEmail: text('invited_email').notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'accepted' | 'declined'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_invites_email').on(table.invitedEmail)],
);

export const tournamentSquadPlayers = pgTable(
  'tournament_squad_players',
  {
    id: serial('id').primaryKey(),
    tournamentId: integer('tournament_id')
      .references(() => tournaments.id, { onDelete: 'cascade' })
      .notNull(),
    teamId: integer('team_id')
      .references(() => tournamentTeams.id, { onDelete: 'cascade' })
      .notNull(),
    playerId: integer('player_id')
      .references(() => players.id)
      .notNull(),
    acquisitionType: text('acquisition_type').notNull(), // 'retained' | 'auction' | 'official' | 'emergency'
    priceLakhs: integer('price_lakhs').notNull().default(0),
    acquiredAt: timestamp('acquired_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_tournament_player').on(table.tournamentId, table.playerId),
    index('idx_squad_team').on(table.teamId),
  ],
);

export const auctionStates = pgTable('auction_states', {
  id: serial('id').primaryKey(),
  tournamentId: integer('tournament_id')
    .references(() => tournaments.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  status: text('status').notNull().default('pending'), // 'pending' | 'active' | 'paused' | 'completed'
  round: integer('round').notNull().default(1),
  nominationOrder: jsonb('nomination_order').$type<number[]>().notNull().default([]),
  currentIndex: integer('current_index').notNull().default(0),
  currentPlayerId: integer('current_player_id').references(() => players.id),
  currentBidLakhs: integer('current_bid_lakhs').notNull().default(0),
  currentBidderTeamId: integer('current_bidder_team_id').references(() => tournamentTeams.id),
  passedTeamIds: jsonb('passed_team_ids').$type<number[]>().notNull().default([]),
  timerEndsAt: timestamp('timer_ends_at'),
  soldCount: integer('sold_count').notNull().default(0),
  unsoldPlayerIds: jsonb('unsold_player_ids').$type<number[]>().notNull().default([]),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const auctionBids = pgTable(
  'auction_bids',
  {
    id: serial('id').primaryKey(),
    tournamentId: integer('tournament_id')
      .references(() => tournaments.id, { onDelete: 'cascade' })
      .notNull(),
    playerId: integer('player_id')
      .references(() => players.id)
      .notNull(),
    teamId: integer('team_id')
      .references(() => tournamentTeams.id, { onDelete: 'cascade' })
      .notNull(),
    bidLakhs: integer('bid_lakhs').notNull(),
    eventType: text('event_type').notNull(), // 'bid' | 'pass' | 'sold' | 'unsold'
    round: integer('round').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_auction_bids_tournament').on(table.tournamentId)],
);

export const matches = pgTable(
  'matches',
  {
    id: serial('id').primaryKey(),
    tournamentId: integer('tournament_id')
      .references(() => tournaments.id, { onDelete: 'cascade' })
      .notNull(),
    matchNumber: integer('match_number').notNull(),
    stage: text('stage').notNull().default('league'), // 'league' | 'qualifier1' | 'eliminator' | 'qualifier2' | 'final'
    homeTeamId: integer('home_team_id').references(() => tournamentTeams.id),
    awayTeamId: integer('away_team_id').references(() => tournamentTeams.id),
    venue: text('venue').notNull(),
    pitchType: text('pitch_type').notNull().default('balanced'), // 'batting' | 'balanced' | 'bowling' | 'spin'
    weather: text('weather').notNull().default('clear'), // 'clear' | 'humid' | 'dew' | 'overcast'
    dewFactor: real('dew_factor').notNull().default(0.1),
    scheduledAt: timestamp('scheduled_at').notNull(),
    status: text('status').notNull().default('scheduled'), // 'scheduled' | 'lobby' | 'toss' | 'in_progress' | 'completed'
    oversLimit: integer('overs_limit').notNull().default(20),
    homeReady: boolean('home_ready').notNull().default(false),
    awayReady: boolean('away_ready').notNull().default(false),
    homeXiConfirmed: boolean('home_xi_confirmed').notNull().default(false),
    awayXiConfirmed: boolean('away_xi_confirmed').notNull().default(false),
    tossWinnerTeamId: integer('toss_winner_team_id').references(() => tournamentTeams.id),
    tossDecision: text('toss_decision'), // 'bat' | 'bowl'
    rngSeed: text('rng_seed').notNull(),
    liveState: jsonb('live_state').$type<MatchLiveState>(),
    winnerTeamId: integer('winner_team_id').references(() => tournamentTeams.id),
    resultSummary: text('result_summary'),
    playerOfMatchId: integer('player_of_match_id').references(() => players.id),
    homeScoreText: text('home_score_text'),
    awayScoreText: text('away_score_text'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_tournament_match_num').on(table.tournamentId, table.matchNumber),
    index('idx_matches_tournament').on(table.tournamentId),
  ],
);

export const matchLineups = pgTable(
  'match_lineups',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    teamId: integer('team_id')
      .references(() => tournamentTeams.id, { onDelete: 'cascade' })
      .notNull(),
    playingXiIds: jsonb('playing_xi_ids').$type<number[]>().notNull(),
    captainId: integer('captain_id')
      .references(() => players.id)
      .notNull(),
    keeperId: integer('keeper_id')
      .references(() => players.id)
      .notNull(),
    impactPlayerId: integer('impact_player_id').references(() => players.id),
    impactPoolIds: jsonb('impact_pool_ids').$type<number[]>().notNull().default([]),
    confirmedAt: timestamp('confirmed_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_match_team_lineup').on(table.matchId, table.teamId)],
);

export const matchDeliveries = pgTable(
  'match_deliveries',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    inningsNumber: integer('innings_number').notNull(),
    overNumber: integer('over_number').notNull(),
    ballInOver: integer('ball_in_over').notNull(),
    sequenceNumber: integer('sequence_number').notNull(),
    battingTeamId: integer('batting_team_id')
      .references(() => tournamentTeams.id)
      .notNull(),
    bowlingTeamId: integer('bowling_team_id')
      .references(() => tournamentTeams.id)
      .notNull(),
    batterId: integer('batter_id')
      .references(() => players.id)
      .notNull(),
    nonStrikerId: integer('non_striker_id')
      .references(() => players.id)
      .notNull(),
    bowlerId: integer('bowler_id')
      .references(() => players.id)
      .notNull(),
    runsBatter: integer('runs_batter').notNull().default(0),
    extras: integer('extras').notNull().default(0),
    extraType: text('extra_type'),
    totalRuns: integer('total_runs').notNull().default(0),
    isLegal: boolean('is_legal').notNull().default(true),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type'),
    dismissedPlayerId: integer('dismissed_player_id').references(() => players.id),
    isFreeHit: boolean('is_free_hit').notNull().default(false),
    scoreAfter: text('score_after').notNull(),
    commentary: text('commentary').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_deliveries_match_seq').on(table.matchId, table.sequenceNumber)],
);

export const playerMatchStats = pgTable(
  'player_match_stats',
  {
    id: serial('id').primaryKey(),
    tournamentId: integer('tournament_id')
      .references(() => tournaments.id, { onDelete: 'cascade' })
      .notNull(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    teamId: integer('team_id')
      .references(() => tournamentTeams.id, { onDelete: 'cascade' })
      .notNull(),
    playerId: integer('player_id')
      .references(() => players.id)
      .notNull(),
    runsScored: integer('runs_scored').notNull().default(0),
    ballsFaced: integer('balls_faced').notNull().default(0),
    fours: integer('fours').notNull().default(0),
    sixes: integer('sixes').notNull().default(0),
    isOut: boolean('is_out').notNull().default(false),
    dismissalText: text('dismissal_text').notNull().default('not out'),
    battingPosition: integer('batting_position'),
    ballsBowled: integer('balls_bowled').notNull().default(0),
    runsConceded: integer('runs_conceded').notNull().default(0),
    wickets: integer('wickets').notNull().default(0),
    maidens: integer('maidens').notNull().default(0),
    wides: integer('wides').notNull().default(0),
    noBalls: integer('no_balls').notNull().default(0),
    catches: integer('catches').notNull().default(0),
  },
  (table) => [
    uniqueIndex('uq_player_match_stat').on(table.matchId, table.playerId),
    index('idx_pms_tournament').on(table.tournamentId),
  ],
);

export const tournamentMessages = pgTable(
  'tournament_messages',
  {
    id: serial('id').primaryKey(),
    tournamentId: integer('tournament_id')
      .references(() => tournaments.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_messages_tournament').on(table.tournamentId)],
);

export const matchMessages = pgTable(
  'match_messages',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_match_messages_match').on(table.matchId)],
);

export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  reporterUserId: integer('reporter_user_id')
    .references(() => users.id)
    .notNull(),
  tournamentId: integer('tournament_id').references(() => tournaments.id, { onDelete: 'set null' }),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('open'), // 'open' | 'reviewed' | 'resolved'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const playerTrades = pgTable(
  'player_trades',
  {
    id: serial('id').primaryKey(),
    tournamentId: integer('tournament_id')
      .references(() => tournaments.id, { onDelete: 'cascade' })
      .notNull(),
    fromTeamId: integer('from_team_id')
      .references(() => tournamentTeams.id, { onDelete: 'cascade' })
      .notNull(),
    toTeamId: integer('to_team_id')
      .references(() => tournamentTeams.id, { onDelete: 'cascade' })
      .notNull(),
    offeredPlayerIds: jsonb('offered_player_ids').$type<number[]>().notNull(),
    requestedPlayerIds: jsonb('requested_player_ids').$type<number[]>().notNull(),
    cashDiffLakhs: integer('cash_diff_lakhs').notNull().default(0),
    status: text('status').notNull().default('pending'), // 'pending' | 'accepted' | 'rejected' | 'cancelled'
    initiatedBy: text('initiated_by').notNull().default('human'), // 'human' | 'ai'
    message: text('message').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at'),
  },
  (table) => [
    index('idx_trades_tournament').on(table.tournamentId),
    index('idx_trades_status').on(table.tournamentId, table.status),
  ],
);

export const customAudio = pgTable('custom_audio', {
  key: text('key').primaryKey(),
  mimeType: text('mime_type').notNull(),
  filename: text('filename').notNull(),
  dataBase64: text('data_base64').notNull(),
  updatedByUserId: integer('updated_by_user_id'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

