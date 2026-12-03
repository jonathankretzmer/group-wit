import { z } from "zod";

export const PhaseSchema = z.enum(["LOBBY", "ANSWER", "VOTE", "FINALE", "RESULTS", "ENDED"]);
export type Phase = z.infer<typeof PhaseSchema>;

export type Role = "host" | "display" | "player";

export const SettingsSchema = z.object({
  useTimer: z.boolean().default(true),
  answerSecs: z.number().int().min(20).max(180).default(30),
  voteSecs: z.number().int().min(15).max(120).default(30),
  finaleSecs: z.number().int().min(10).max(60).default(10),
  pairsPerVoter: z.number().int().min(3).max(20).default(8),
  maxAnswerChars: z.number().int().min(20).max(140).default(80),
  maxPlayers: z.number().int().min(1).max(500).default(200),
  expiryHours: z.number().int().min(1).default(24),
  numRounds: z.number().int().min(1).max(50).default(15),
});
export type Settings = z.infer<typeof SettingsSchema>;
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

const SettingsPartialSchema = SettingsSchema.partial();

// --- Client -> server ---------------------------------------------------

const PingSchema = z.object({ type: z.literal("ping") });

const JoinSchema = z.object({
  type: z.literal("join"),
  nickname: z.string(),
  msgId: z.string().optional(),
});

const SubmitAnswerSchema = z.object({
  type: z.literal("answer"),
  roundId: z.string(),
  text: z.string(),
  msgId: z.string().optional(),
});

const PassSchema = z.object({
  type: z.literal("answer.pass"),
  roundId: z.string(),
  msgId: z.string().optional(),
});

const PairVoteSchema = z.object({
  type: z.literal("pair.vote"),
  pairId: z.string(),
  choice: z.enum(["l", "r", "skip"]),
  msgId: z.string().optional(),
});

const FinaleVoteSchema = z.object({
  type: z.literal("finale.vote"),
  roundId: z.string(),
  choice: z.enum(["a", "b"]),
  msgId: z.string().optional(),
});

const SetLibrariesSchema = z.object({
  type: z.literal("host.setLibraries"),
  libraryIds: z.array(z.string()).min(1),
});

const RerollSchema = z.object({ type: z.literal("host.reroll") });

const StartRoundSchema = z.object({
  type: z.literal("host.startRound"),
  promptId: z.string().optional(),
});

const AdvanceSchema = z.object({ type: z.literal("host.advance") });
const ExtendSchema = z.object({ type: z.literal("host.extend") });
const CancelRoundSchema = z.object({ type: z.literal("host.cancelRound") });
const ToLobbySchema = z.object({ type: z.literal("host.toLobby") });

const KickSchema = z.object({
  type: z.literal("host.kick"),
  playerId: z.string(),
});

const UpdateSettingsSchema = z.object({
  type: z.literal("host.settings"),
  settings: SettingsPartialSchema,
});

const EndGameSchema = z.object({ type: z.literal("host.endGame") });

export const ClientMessageSchema = z.discriminatedUnion("type", [
  PingSchema,
  JoinSchema,
  SubmitAnswerSchema,
  PassSchema,
  PairVoteSchema,
  FinaleVoteSchema,
  SetLibrariesSchema,
  RerollSchema,
  StartRoundSchema,
  AdvanceSchema,
  ExtendSchema,
  CancelRoundSchema,
  ToLobbySchema,
  KickSchema,
  UpdateSettingsSchema,
  EndGameSchema,
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

// --- Server -> client -----------------------------------------------------

export const ERROR_CODES = [
  "bad_message",
  "wrong_phase",
  "not_joined",
  "nickname_taken",
  "nickname_invalid",
  "answer_invalid",
  "not_eligible",
  "unknown_pair",
  "already_voted",
  "forbidden",
  "unknown_library",
  "no_prompts_left",
  "no_rounds_left",
  "already_answered",
  "game_full",
  "rate_limited",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const CloseCode = {
  UNAUTHORISED: 4001,
  KICKED: 4003,
  GAME_NOT_FOUND: 4004,
  REPLACED: 4009,
  EXPIRED: 4010,
} as const;

export type AnswerPublic = { id: string; text: string };

export type LeaderRow = {
  playerId: string;
  nickname: string;
  score: number;
  roundsWon: number;
  rank: number;
};

export type RoundResultAnswer = AnswerPublic & {
  authorId: string;
  authorNickname: string;
  winRate: number;
};

export type RoundResults = {
  void?: boolean;
  walkover?: boolean;
  winnerIds?: string[];
  finaleVoteSplit?: { a: number; b: number };
  finalists?: {
    a: AnswerPublic & { authorId: string; authorNickname: string };
    b: AnswerPublic & { authorId: string; authorNickname: string };
  };
  topAnswers?: RoundResultAnswer[];
};

export type PlayerRoundSummary = {
  points: number;
  breakdown: Record<string, number>;
  answerWinRate?: number;
  newRank: number;
};

export type Welcome = {
  type: "welcome";
  role: Role;
  you?: { playerId: string; nickname?: string };
};

export type State = {
  type: "state";
  serverNow: number;
  phase: Phase;
  phaseEndsAt?: number;
  round?: {
    id: string;
    number: number;
    prompt: string;
    answerCount?: number;
    finalists?: { a: AnswerPublic; b: AnswerPublic };
    results?: RoundResults;
  };
  playerCount: number;
  totalRounds: number;
  leaderboard?: LeaderRow[];
  host?: {
    libraryIds: string[];
    libraryNames: string[];
    promptPreview?: { id: string; text: string };
    settings: Settings;
    remainingPrompts: number;
    players: { id: string; nickname: string; score: number; connected: boolean }[];
  };
  me?: {
    nickname?: string;
    score: number;
    rank?: number;
    answered?: boolean;
    myAnswer?: string;
    passed?: boolean;
    canAnswer?: boolean;
    canVote?: boolean;
    finaleVote?: "a" | "b";
    lastRound?: PlayerRoundSummary;
  };
};

export type PairOffer = {
  type: "pair.offer";
  pairId: string;
  left: AnswerPublic;
  right: AnswerPublic;
  index: number;
  cap: number;
};

export type PairsDone = { type: "pair.done" };

export type Progress = {
  type: "progress";
  answered?: number;
  passed?: number;
  votesCast?: number;
  finaleVotes?: number;
  eligible?: number;
};

export type Ack = { type: "ack"; msgId: string };

export type ErrorMsg = {
  type: "error";
  code: ErrorCode;
  message: string;
  msgId?: string;
};

export type ServerMessage = Welcome | State | PairOffer | PairsDone | Progress | Ack | ErrorMsg;
