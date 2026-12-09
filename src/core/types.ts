// Shared domain types. All money is virtual dollars.

export type Profile = 'demo' | 'live';
export type LeagueCode = 'EPL' | 'UCL' | 'UEL' | 'UECL' | 'LALIGA' | 'SERIEA' | 'BUNDES' | 'LIGUE1' | 'CHAMP' | 'INTL' | 'ELITE';
export type MarketType = '1X2' | 'OU' | 'AH' | 'BTTS' | 'DC' | 'CS' | 'TT' | 'DNB' | 'WM' | 'WTN' | 'CLS' | 'OE' | 'EG' | 'RB' | 'RT' | 'SC' | 'PC' | 'PS' | 'COR' | 'CRD';
export type DataSource = 'demo' | 'apifootball' | 'oddsapi' | 'espn' | 'fd' | 'ls';

export type FixtureStatus =
  | 'scheduled'
  | 'live'
  | 'finished'
  | 'postponed'
  | 'cancelled'
  | 'abandoned'
  | 'awarded';

export interface Team {
  id: string;
  name: string;
}

/** One priced outcome. `fair` is the de-margined (effective) probability, i.e. 1 / fair odds. */
export interface Selection {
  key: string; // '1X2:H' | 'OU:2.5:O' | 'AH:H:-0.25' | 'BTTS:Y' ...
  odds: number;
  fair: number;
  src: 'market' | 'model';
}

export interface ModelParams {
  lh: number; // expected home goals
  la: number; // expected away goals
  rho: number; // Dixon–Coles low-score correlation
}

/** A player offered in goalscorer markets. */
export interface Player {
  id: string;
  name: string;
  team: 'H' | 'A';
  /** Share of the team's goals this player scores when he plays (0..1). */
  share: number;
  /** How likely he is to play (0..1), when known; the other figures are given that he plays. */
  plays?: number;
  /** Expected cards (yellow or red) per appearance, when known. */
  card?: number;
  /** Share of the team's goals this player sets up (assists), when known. */
  assist?: number;
  /** Expected shots per match that are not goals: on target (saved) and off target or blocked. */
  saved?: number;
  missed?: number;
}

/** Expected corners and cards per team, used to price those markets. */
export interface PropModel {
  corners?: { h: number; a: number };
  cards?: { h: number; a: number };
}

/** Match details used to settle goalscorer, corner and card markets. */
export interface MatchStats {
  corners?: { home: number; away: number };
  cards?: { home: number; away: number };
  /** Goals per player id (own goals excluded). */
  goals?: Record<string, number>;
  /** First goalscorer (own goals do not count); null when no player scored. */
  first?: string | null;
  /** Ids of players who took part (started or came on). */
  played?: string[];
  /** Ids of players shown a yellow or red card. */
  booked?: string[];
  /** Assists per player id (goals that count), when the source lists them. */
  assists?: Record<string, number>;
  /** Shots and shots on target (goals included) per player id, when the source has them. */
  shots?: Record<string, [number, number]>;
}

export interface Fixture {
  id: string;
  source: DataSource;
  league: LeagueCode;
  kickoff: number; // epoch ms
  home: Team;
  away: Team;
  status: FixtureStatus;
  /** Regular-time (90 min + stoppage) score, used for settlement. */
  score?: { home: number; away: number };
  selections: Selection[];
  model?: ModelParams;
  /** 1X2 overround of the market (e.g. 0.05), used to price derived markets. */
  margin?: number;
  oddsUpdatedAt?: number;
  updatedAt: number;
  players?: Player[];
  props?: PropModel;
  stats?: MatchStats;
  /** Recent meetings of the two teams (newest first), when the data source has them. */
  h2h?: { date: number; home: string; away: string; hg: number; ag: number }[];
  round?: string;
  ref?: Record<string, string | number>;
  /** While the match is on: the live state the in-play prices come from (never stored). */
  live?: LiveInfo;
  /** Goals and red cards by match minute (45.02 = 45+2), to check in-play predictions. */
  timeline?: TimelineEvent[];
}

export interface LiveInfo {
  /** When the live state was read. */
  at: number;
  /** Match minute (45.02 = 45+2); 45 at half-time. */
  minute: number;
  /** Half-time, a goal under review, or no minute known: prices are suspended. */
  halfTime?: boolean;
  suspended?: boolean;
  score: { home: number; away: number };
  reds: { home: number; away: number };
}

export interface TimelineEvent {
  m: number;
  k: 'g' | 'r';
}

/** Outcome of one selection at a final score. */
export type Outcome = 'W' | 'HW' | 'P' | 'HL' | 'L';
export type LegResult = Outcome | 'V'; // V = void

export interface BetSel {
  key: string;
  market: MarketType;
  odds: number;
  fair: number;
  src: 'market' | 'model';
  /** Player name for goalscorer selections. */
  name?: string;
}

export interface BetLeg {
  fixtureId: string;
  league: LeagueCode;
  home: string;
  away: string;
  kickoff: number;
  builder: boolean;
  sels: BetSel[];
  odds: number;
  /** Fair probability of the leg (joint probability for a Bet Builder). */
  fair: number;
  /** Expected settlement factor at fair prices (accounts for pushes / half results). */
  expFactor: number;
  result?: LegResult;
  factor?: number;
  score?: { home: number; away: number };
  settledAt?: number;
  /** Last odds seen before kick-off (for closing-line comparison). */
  closeOdds?: number;
  /** Placed while the match was on: the minute, total goals and red cards at that moment. */
  inplay?: { minute: number; goals: number; reds: number; score: { home: number; away: number } };
}

export type BetOutcome = 'won' | 'lost' | 'void';

export interface Bet {
  id: string;
  profile: Profile;
  placedAt: number;
  stake: number;
  legs: BetLeg[];
  odds: number;
  fair: number;
  expFactor: number;
  userProb?: number; // 0..1, the user's own estimate (optional)
  status: 'open' | 'settled';
  outcome?: BetOutcome;
  ret?: number; // amount returned (stake * product of factors)
  settledAt?: number;
}

/** adjust: a one-off correction (for example after two separate games were wrongly combined). */
export type LedgerType = 'start' | 'allowance' | 'stake' | 'return' | 'adjust';

export interface LedgerEntry {
  id?: number;
  profile: Profile;
  ts: number;
  type: LedgerType;
  amount: number; // positive = in, negative = out
  betId?: string;
}

export type BetCategory = 'single' | 'acca' | 'builder';
