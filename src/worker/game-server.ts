import { Server, type Connection, type ConnectionContext, type WSMessage } from "partyserver";
import {
  ClientMessageSchema,
  CloseCode,
  DEFAULT_SETTINGS,
  SettingsSchema,
  type ClientMessage,
  type ErrorCode,
  type LeaderRow,
  type PairOffer,
  type Phase,
  type PlayerRoundSummary,
  type Progress,
  type Role,
  type RoundResultAnswer,
  type RoundResults,
  type ServerMessage,
  type Settings,
  type State,
} from "../shared/protocol";
import * as db from "./db";
import { createPairingState, nextPair, pairCap, pairKey, type PairingState } from "../shared/pairing";
import {
  qualifyingScore,
  rankAnswers,
  scoreRound,
  type RoundAnswerInput,
} from "../shared/scoring";
import { getLibraries, mergedPrompts, pickRandomPrompt } from "../shared/libraries";

const GRACE_MS = 3000;
const EXTEND_MS = 15000;
const MAX_EXTENSIONS = 3;
const RATE_BURST = 20;
const RATE_SUSTAINED_PER_SEC = 5;
const PROGRESS_COALESCE_MS = 250;

type ConnState = { role: Role; playerId?: string };

class GameError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class GameServer extends Server<Env> {
  static options = { hibernate: true };

  private initialized = false;
  private hostTokenHash = "";
  private libraryIds: string[] = [];
  private settings: Settings = DEFAULT_SETTINGS;
  private phase: Phase = "LOBBY";
  private currentRoundId: string | null = null;
  private phaseEndsAt: number | null = null;
  private extensionsUsed = 0;
  private lastActivityAt = 0;
  private promptPreview: { id: string; text: string } | null = null;
  private lastResults: RoundResults | null = null;
  private lastRoundSummaries: Map<string, PlayerRoundSummary> = new Map();
  private pairingState: PairingState | null = null;
  private seenPairs: Map<string, Set<string>> = new Map();
  private rateBuckets: Map<string, { tokens: number; last: number }> = new Map();
  private progressTimer: ReturnType<typeof setTimeout> | null = null;

  private get sqlFn(): db.SqlFn {
    return this.sql.bind(this);
  }

  async onStart() {
    const sql = this.sqlFn;
    db.runMigrations(sql);
    const code = db.getMetaJSON<string>(sql, "code");
    if (code === undefined) {
      this.initialized = false;
      return;
    }

    this.initialized = true;
    this.hostTokenHash = db.getMetaJSON<string>(sql, "hostTokenHash") ?? "";
    this.libraryIds = db.getMetaJSON<string[]>(sql, "libraryIds") ?? [];
    this.settings = db.getMetaJSON<Settings>(sql, "settings") ?? DEFAULT_SETTINGS;
    this.phase = db.getMetaJSON<Phase>(sql, "phase") ?? "LOBBY";
    this.currentRoundId = db.getMetaJSON<string | null>(sql, "currentRoundId") ?? null;
    this.phaseEndsAt = db.getMetaJSON<number | null>(sql, "phaseEndsAt") ?? null;
    this.extensionsUsed = db.getMetaJSON<number>(sql, "extensionsUsed") ?? 0;
    this.lastActivityAt = db.getMetaJSON<number>(sql, "lastActivityAt") ?? Date.now();
    this.promptPreview = db.getMetaJSON<{ id: string; text: string } | null>(sql, "promptPreview") ?? null;
    this.lastResults = db.getMetaJSON<RoundResults | null>(sql, "lastResults") ?? null;
    this.lastRoundSummaries = new Map(
      Object.entries(db.getMetaJSON<Record<string, PlayerRoundSummary>>(sql, "lastRoundSummaries") ?? {}),
    );

    this.pairingState = null;
    this.seenPairs = new Map();
    if (this.phase === "VOTE" && this.currentRoundId) {
      const answers = db.listAnswers(sql, this.currentRoundId);
      this.pairingState = createPairingState(answers.map((a) => ({ id: a.id, authorId: a.player_id })));
      for (const p of db.listPairsForRound(sql, this.currentRoundId)) {
        this.pairingState.exposure.set(p.answer_l, (this.pairingState.exposure.get(p.answer_l) ?? 0) + 1);
        this.pairingState.exposure.set(p.answer_r, (this.pairingState.exposure.get(p.answer_r) ?? 0) + 1);
        const seen = this.seenPairs.get(p.voter_id) ?? new Set<string>();
        seen.add(pairKey(p.answer_l, p.answer_r));
        this.seenPairs.set(p.voter_id, seen);
      }
    }
  }

  /** Called via RPC by the Worker on game creation (SPEC §7.1). */
  async init(props: {
    code: string;
    hostTokenHash: string;
    libraryIds: string[];
    settings?: Partial<Settings>;
  }): Promise<"OK" | "ALREADY_EXISTS"> {
    await this.__unsafe_ensureInitialized();
    const sql = this.sqlFn;
    if (db.getMeta(sql, "code") !== undefined) return "ALREADY_EXISTS";

    const now = Date.now();
    const settings = SettingsSchema.parse(props.settings ?? {});
    db.setMeta(sql, "code", props.code);
    db.setMeta(sql, "hostTokenHash", props.hostTokenHash);
    db.setMeta(sql, "libraryIds", props.libraryIds);
    db.setMeta(sql, "settings", settings);
    db.setMeta(sql, "phase", "LOBBY");
    db.setMeta(sql, "currentRoundId", null);
    db.setMeta(sql, "phaseEndsAt", null);
    db.setMeta(sql, "extensionsUsed", 0);
    db.setMeta(sql, "createdAt", now);
    db.setMeta(sql, "lastActivityAt", now);
    db.setMeta(sql, "promptPreview", null);
    db.setMeta(sql, "lastResults", null);
    db.setMeta(sql, "lastRoundSummaries", {});

    this.initialized = true;
    this.hostTokenHash = props.hostTokenHash;
    this.libraryIds = props.libraryIds;
    this.settings = settings;
    this.phase = "LOBBY";
    this.currentRoundId = null;
    this.phaseEndsAt = null;
    this.extensionsUsed = 0;
    this.lastActivityAt = now;
    this.promptPreview = null;
    this.lastResults = null;
    this.lastRoundSummaries = new Map();

    this.scheduleExpiry();
    return "OK";
  }

  getConnectionTags(_connection: Connection, context: ConnectionContext): string[] {
    const role = new URL(context.request.url).searchParams.get("role") ?? "player";
    return [role];
  }

  async onConnect(connection: Connection, ctx: ConnectionContext) {
    if (!this.initialized) {
      connection.close(CloseCode.GAME_NOT_FOUND, "game_not_found");
      return;
    }
    const url = new URL(ctx.request.url);
    const role = (url.searchParams.get("role") as Role | null) ?? "player";
    const sql = this.sqlFn;

    if (this.phase === "ENDED" && role === "player") {
      connection.setState({ role, playerId: connection.id });
      this.sendStateTo(connection);
      return;
    }

    if (role === "host") {
      const token = url.searchParams.get("token") ?? "";
      if (!(await this.checkHostToken(token))) {
        connection.close(CloseCode.UNAUTHORISED, "unauthorised");
        return;
      }
      connection.setState({ role: "host" });
    } else if (role === "display") {
      connection.setState({ role: "display" });
    } else {
      const playerId = connection.id;
      for (const other of this.getConnections<ConnState>()) {
        if (other.id === playerId && other !== connection) other.close(CloseCode.REPLACED, "replaced");
      }
      connection.setState({ role: "player", playerId });
    }

    const state = connection.state as ConnState;
    this.send(connection, {
      type: "welcome",
      role,
      you:
        state.role === "player" && state.playerId
          ? { playerId: state.playerId, nickname: db.getPlayer(sql, state.playerId)?.nickname }
          : undefined,
    });
    this.sendStateTo(connection);
    if (state.role === "player" && this.phase === "VOTE") this.offerNextPair(connection);
  }

  async onClose(connection: Connection) {
    this.rateBuckets.delete(connection.id);
    this.maybeEarlyAdvance();
  }

  /** Token bucket per connection: 20 msg burst, refilling at 5/s (SPEC §13). */
  private checkRateLimit(connection: Connection): boolean {
    const now = Date.now();
    const bucket = this.rateBuckets.get(connection.id) ?? { tokens: RATE_BURST, last: now };
    const elapsedSec = (now - bucket.last) / 1000;
    bucket.tokens = Math.min(RATE_BURST, bucket.tokens + elapsedSec * RATE_SUSTAINED_PER_SEC);
    bucket.last = now;
    if (bucket.tokens < 1) {
      this.rateBuckets.set(connection.id, bucket);
      return false;
    }
    bucket.tokens -= 1;
    this.rateBuckets.set(connection.id, bucket);
    return true;
  }

  async onMessage(connection: Connection, message: WSMessage) {
    if (!this.initialized || typeof message !== "string") return;
    if (!this.checkRateLimit(connection)) {
      this.sendError(connection, "rate_limited", "Too many messages — slow down");
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(message);
    } catch {
      this.sendError(connection, "bad_message", "Invalid JSON");
      return;
    }
    const parsed = ClientMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.sendError(connection, "bad_message", "Invalid message");
      return;
    }
    const msg = parsed.data;
    const state = (connection.state ?? { role: "player" }) as ConnState;
    const msgId = "msgId" in msg ? msg.msgId : undefined;
    try {
      await this.handleMessage(connection, state, msg);
      if (msgId) this.send(connection, { type: "ack", msgId });
    } catch (e) {
      if (e instanceof GameError) {
        this.sendError(connection, e.code, e.message, msgId);
      } else {
        throw e;
      }
    }
  }

  async onAlarm() {
    const sql = this.sqlFn;
    const purpose = db.getMetaJSON<"phase" | "expiry">(sql, "alarmPurpose");
    const now = Date.now();
    if (purpose === "phase") {
      if (this.phaseEndsAt !== null && now >= this.phaseEndsAt) this.advancePhase();
      return;
    }
    if (purpose === "expiry") {
      if (now >= this.expiryAt()) {
        for (const c of this.getConnections()) c.close(CloseCode.EXPIRED, "expired");
        await this.ctx.storage.deleteAll();
        return;
      }
      this.scheduleExpiry();
    }
  }

  private async checkHostToken(token: string): Promise<boolean> {
    if (!token) return false;
    return timingSafeEqual(await sha256Hex(token), this.hostTokenHash);
  }

  private async handleMessage(connection: Connection, state: ConnState, msg: ClientMessage) {
    switch (msg.type) {
      case "ping":
        return;
      case "join":
        return this.handleJoin(state, msg);
      case "answer":
        return this.handleAnswer(connection, state, msg);
      case "answer.pass":
        return this.handlePass(connection, state, msg);
      case "pair.vote":
        return this.handlePairVote(connection, state, msg);
      case "finale.vote":
        return this.handleFinaleVote(state, msg);
      case "host.setLibraries":
        return this.handleSetLibraries(state, msg);
      case "host.reroll":
        return this.handleReroll(state);
      case "host.startRound":
        return this.handleStartRound(state, msg);
      case "host.advance":
        return this.handleAdvance(state);
      case "host.extend":
        return this.handleExtend(state);
      case "host.cancelRound":
        return this.handleCancelRound(state);
      case "host.toLobby":
        return this.handleToLobby(state);
      case "host.kick":
        return this.handleKick(state, msg);
      case "host.settings":
        return this.handleSettings(state, msg);
      case "host.endGame":
        return this.handleEndGame(state);
    }
  }

  // --- player message handlers --------------------------------------------

  private handleJoin(state: ConnState, msg: { nickname: string }) {
    if (state.role !== "player" || !state.playerId) throw new GameError("forbidden", "Players only");
    const sql = this.sqlFn;
    const nickname = msg.nickname.trim().replace(/\s+/g, " ");
    if (nickname.length < 1 || nickname.length > 24) {
      throw new GameError("nickname_invalid", "Nickname must be 1-24 characters");
    }
    const nickKey = nickname.toLowerCase();
    const playerId = state.playerId;

    if (!db.getPlayer(sql, playerId)) {
      const byNick = db.getPlayerByNickKey(sql, nickKey);
      if (byNick && byNick.id !== playerId) throw new GameError("nickname_taken", "Nickname already taken");
      if (db.listActivePlayers(sql).length >= this.settings.maxPlayers) {
        throw new GameError("game_full", "Game is full");
      }
      db.insertPlayer(sql, { id: playerId, nickname, nickKey, joinedAt: Date.now() });
    }
    this.touchActivity();
    this.broadcastState();
  }

  private handleAnswer(connection: Connection, state: ConnState, msg: { roundId: string; text: string }) {
    if (state.role !== "player" || !state.playerId) throw new GameError("forbidden", "Players only");
    if (this.phase !== "ANSWER") throw new GameError("wrong_phase", "Not in the answer phase");
    if (msg.roundId !== this.currentRoundId) throw new GameError("wrong_phase", "Stale round");
    const text = msg.text.trim().replace(/\s+/g, " ");
    if (text.length < 1 || text.length > this.settings.maxAnswerChars) {
      throw new GameError("answer_invalid", `Answer must be 1-${this.settings.maxAnswerChars} characters`);
    }
    const sql = this.sqlFn;
    const existing = db.getAnswerByPlayer(sql, msg.roundId, state.playerId);
    if (existing) {
      // A replayed PartySocket message for the same submit is a harmless no-op (D10);
      // a distinct second submit is a real edit attempt and is locked out.
      if (existing.text !== text) throw new GameError("already_answered", "Your answer is already submitted");
      this.sendStateTo(connection);
      return;
    }
    db.upsertAnswer(sql, {
      id: crypto.randomUUID(),
      roundId: msg.roundId,
      playerId: state.playerId,
      text,
      submittedAt: Date.now(),
    });
    db.clearPass(sql, msg.roundId, state.playerId);
    this.touchActivity();
    this.maybeEarlyAdvance();
    this.broadcastProgress();
    this.sendStateTo(connection);
  }

  private handlePass(connection: Connection, state: ConnState, msg: { roundId: string }) {
    if (state.role !== "player" || !state.playerId) throw new GameError("forbidden", "Players only");
    if (this.phase !== "ANSWER") throw new GameError("wrong_phase", "Not in the answer phase");
    if (msg.roundId !== this.currentRoundId) throw new GameError("wrong_phase", "Stale round");
    const sql = this.sqlFn;
    if (db.getAnswerByPlayer(sql, msg.roundId, state.playerId)) {
      throw new GameError("already_answered", "Your answer is already submitted");
    }
    db.setPass(sql, msg.roundId, state.playerId, Date.now());
    this.touchActivity();
    this.maybeEarlyAdvance();
    this.broadcastProgress();
    this.sendStateTo(connection);
  }

  private handlePairVote(connection: Connection, state: ConnState, msg: { pairId: string; choice: "l" | "r" | "skip" }) {
    if (state.role !== "player" || !state.playerId) throw new GameError("forbidden", "Players only");
    if (this.phase !== "VOTE") throw new GameError("wrong_phase", "Not in the vote phase");
    const sql = this.sqlFn;
    const pair = db.getPair(sql, msg.pairId);
    if (!pair || pair.voter_id !== state.playerId || pair.round_id !== this.currentRoundId) {
      throw new GameError("unknown_pair", "Unknown or stale pair");
    }
    if (pair.choice === null) {
      db.votePair(sql, pair.id, msg.choice, Date.now());
      if (msg.choice === "l") db.incrementAnswerWins(sql, pair.answer_l);
      if (msg.choice === "r") db.incrementAnswerWins(sql, pair.answer_r);
      if (msg.choice !== "skip") {
        db.incrementAnswerComparisons(sql, pair.answer_l);
        db.incrementAnswerComparisons(sql, pair.answer_r);
      }
      this.touchActivity();
      this.broadcastProgress();
    }
    this.offerNextPair(connection);
    this.maybeEarlyAdvance();
  }

  private handleFinaleVote(state: ConnState, msg: { roundId: string; choice: "a" | "b" }) {
    if (state.role !== "player" || !state.playerId) throw new GameError("forbidden", "Players only");
    if (this.phase !== "FINALE") throw new GameError("wrong_phase", "Not in the finale");
    if (msg.roundId !== this.currentRoundId) throw new GameError("wrong_phase", "Stale round");
    const sql = this.sqlFn;
    const round = db.getRound(sql, msg.roundId)!;
    const answer = db.getAnswerByPlayer(sql, msg.roundId, state.playerId);
    if (answer && (answer.id === round.finalist_a || answer.id === round.finalist_b)) {
      throw new GameError("not_eligible", "Finalists can't vote in their own finale");
    }
    db.upsertFinaleVote(sql, msg.roundId, state.playerId, msg.choice, Date.now());
    this.touchActivity();
    this.broadcastProgress();
    this.maybeEarlyAdvance();
  }

  // --- host message handlers ----------------------------------------------

  private requireHost(state: ConnState) {
    if (state.role !== "host") throw new GameError("forbidden", "Host only");
  }

  private requireBetweenRounds() {
    if (this.phase !== "LOBBY" && this.phase !== "RESULTS") {
      throw new GameError("wrong_phase", "Only available in the lobby or between rounds");
    }
  }

  private handleSetLibraries(state: ConnState, msg: { libraryIds: string[] }) {
    this.requireHost(state);
    this.requireBetweenRounds();
    const libraries = getLibraries(msg.libraryIds);
    if (libraries.length !== msg.libraryIds.length) throw new GameError("unknown_library", "Unknown library");
    this.libraryIds = msg.libraryIds;
    db.setMeta(this.sqlFn, "libraryIds", this.libraryIds);
    this.promptPreview = null;
    db.setMeta(this.sqlFn, "promptPreview", null);
    this.touchActivity();
    this.broadcastState();
  }

  private handleReroll(state: ConnState) {
    this.requireHost(state);
    this.requireBetweenRounds();
    const prompts = mergedPrompts(getLibraries(this.libraryIds));
    if (prompts.length === 0) throw new GameError("unknown_library", "Unknown library");
    const sql = this.sqlFn;
    const used = new Set(db.listUsedPromptIds(sql));
    if (this.promptPreview) used.add(this.promptPreview.id);
    const prompt = pickRandomPrompt(prompts, used);
    if (!prompt) throw new GameError("no_prompts_left", "No prompts left in the selected libraries");
    this.promptPreview = { id: prompt.id, text: prompt.text };
    db.setMeta(sql, "promptPreview", this.promptPreview);
    this.touchActivity();
    this.broadcastState();
  }

  private handleStartRound(state: ConnState, msg: { promptId?: string }) {
    this.requireHost(state);
    this.requireBetweenRounds();
    const sql = this.sqlFn;
    if (db.countRounds(sql) >= this.settings.numRounds) {
      throw new GameError("no_rounds_left", `This game is configured for ${this.settings.numRounds} rounds`);
    }
    const prompts = mergedPrompts(getLibraries(this.libraryIds));
    if (prompts.length === 0) throw new GameError("unknown_library", "Unknown library");
    const used = new Set(db.listUsedPromptIds(sql));

    let prompt = msg.promptId ? prompts.find((p) => p.id === msg.promptId) : this.promptPreview;
    if (!prompt || used.has(prompt.id)) prompt = pickRandomPrompt(prompts, used);
    if (!prompt) throw new GameError("no_prompts_left", "No prompts left in the selected libraries");

    const roundId = crypto.randomUUID();
    db.insertRound(sql, {
      id: roundId,
      number: db.countRounds(sql) + 1,
      promptId: prompt.id,
      promptText: prompt.text,
      startedAt: Date.now(),
    });
    db.markPromptUsed(sql, prompt.id);

    this.currentRoundId = roundId;
    db.setMeta(sql, "currentRoundId", roundId);
    this.promptPreview = null;
    db.setMeta(sql, "promptPreview", null);
    this.lastResults = null;
    db.setMeta(sql, "lastResults", null);
    this.lastRoundSummaries = new Map();
    db.setMeta(sql, "lastRoundSummaries", {});
    this.pairingState = null;
    this.seenPairs = new Map();
    this.setPhase("ANSWER");
  }

  private handleAdvance(state: ConnState) {
    this.requireHost(state);
    if (this.phase !== "ANSWER" && this.phase !== "VOTE" && this.phase !== "FINALE") {
      throw new GameError("wrong_phase", "Nothing to advance");
    }
    this.touchActivity();
    this.advancePhase();
  }

  private handleExtend(state: ConnState) {
    this.requireHost(state);
    if (this.phase !== "ANSWER" && this.phase !== "VOTE" && this.phase !== "FINALE") {
      throw new GameError("wrong_phase", "Nothing to extend");
    }
    if (this.extensionsUsed >= MAX_EXTENSIONS) throw new GameError("forbidden", "Maximum extensions reached");
    const sql = this.sqlFn;
    this.extensionsUsed++;
    db.setMeta(sql, "extensionsUsed", this.extensionsUsed);
    this.phaseEndsAt = (this.phaseEndsAt ?? Date.now()) + EXTEND_MS;
    db.setMeta(sql, "phaseEndsAt", this.phaseEndsAt);
    void this.ctx.storage.setAlarm(this.phaseEndsAt);
    db.setMeta(sql, "alarmPurpose", "phase");
    this.touchActivity();
    this.broadcastState();
  }

  private handleCancelRound(state: ConnState) {
    this.requireHost(state);
    if (this.phase !== "ANSWER" && this.phase !== "VOTE" && this.phase !== "FINALE") {
      throw new GameError("wrong_phase", "No active round to cancel");
    }
    const sql = this.sqlFn;
    if (this.currentRoundId) {
      db.completeRound(sql, this.currentRoundId, { endedAt: Date.now(), status: "void", winnerIds: [] });
    }
    this.currentRoundId = null;
    db.setMeta(sql, "currentRoundId", null);
    this.pairingState = null;
    this.seenPairs = new Map();
    this.touchActivity();
    this.setPhase("LOBBY");
  }

  private handleToLobby(state: ConnState) {
    this.requireHost(state);
    if (this.phase !== "RESULTS") throw new GameError("wrong_phase", "Can only return to the lobby from results");
    this.touchActivity();
    this.setPhase("LOBBY");
  }

  private handleKick(state: ConnState, msg: { playerId: string }) {
    this.requireHost(state);
    const sql = this.sqlFn;
    if (!db.getPlayer(sql, msg.playerId)) throw new GameError("not_eligible", "Unknown player");
    db.setPlayerKicked(sql, msg.playerId);
    this.getConnection<ConnState>(msg.playerId)?.close(CloseCode.KICKED, "kicked");
    this.touchActivity();
    this.maybeEarlyAdvance();
    this.broadcastState();
  }

  private handleSettings(state: ConnState, msg: { settings: Partial<Settings> }) {
    this.requireHost(state);
    this.requireBetweenRounds();
    this.settings = SettingsSchema.parse({ ...this.settings, ...msg.settings });
    db.setMeta(this.sqlFn, "settings", this.settings);
    this.touchActivity();
    this.broadcastState();
  }

  private handleEndGame(state: ConnState) {
    this.requireHost(state);
    this.requireBetweenRounds();
    this.touchActivity();
    this.setPhase("ENDED");
  }

  // --- phase machine -------------------------------------------------------

  private setPhase(phase: Phase) {
    this.touchActivity();
    this.phase = phase;
    const sql = this.sqlFn;
    db.setMeta(sql, "phase", phase);
    this.extensionsUsed = 0;
    db.setMeta(sql, "extensionsUsed", 0);

    if ((phase === "ANSWER" || phase === "VOTE" || phase === "FINALE") && this.settings.useTimer) {
      const secs =
        phase === "ANSWER" ? this.settings.answerSecs : phase === "VOTE" ? this.settings.voteSecs : this.settings.finaleSecs;
      this.phaseEndsAt = Date.now() + secs * 1000;
      db.setMeta(sql, "phaseEndsAt", this.phaseEndsAt);
      db.setMeta(sql, "alarmPurpose", "phase");
      void this.ctx.storage.setAlarm(this.phaseEndsAt);
    } else {
      this.phaseEndsAt = null;
      db.setMeta(sql, "phaseEndsAt", null);
      this.scheduleExpiry();
    }

    this.broadcastState();
    if (phase === "VOTE") this.offerPairsToAllVoters();
  }

  private expiryAt(): number {
    return this.lastActivityAt + this.settings.expiryHours * 3_600_000;
  }

  private scheduleExpiry() {
    db.setMeta(this.sqlFn, "alarmPurpose", "expiry");
    void this.ctx.storage.setAlarm(this.expiryAt());
  }

  private touchActivity() {
    this.lastActivityAt = Date.now();
    db.setMeta(this.sqlFn, "lastActivityAt", this.lastActivityAt);
  }

  private advancePhase() {
    if (this.phase === "ANSWER") this.finishAnswerPhase();
    else if (this.phase === "VOTE") this.finishVotePhase();
    else if (this.phase === "FINALE") this.finishRound();
  }

  private finishAnswerPhase() {
    const sql = this.sqlFn;
    const roundId = this.currentRoundId;
    if (!roundId) return;
    const answers = db.listAnswers(sql, roundId);
    if (answers.length <= 1) {
      this.finishRound();
      return;
    }
    if (answers.length === 2) {
      db.setRoundFinalists(sql, roundId, answers[0].id, answers[1].id);
      this.setPhase("FINALE");
      return;
    }
    this.pairingState = createPairingState(answers.map((a) => ({ id: a.id, authorId: a.player_id })));
    this.seenPairs = new Map();
    this.setPhase("VOTE");
  }

  private finishVotePhase() {
    const sql = this.sqlFn;
    const roundId = this.currentRoundId;
    if (!roundId) return;
    const answers = db.listAnswers(sql, roundId);
    const ranked = rankAnswers(
      answers.map((a) => ({ id: a.id, authorId: a.player_id, wins: a.wins, comparisons: a.comparisons, submittedAt: a.submitted_at })),
      roundId,
    );
    db.setRoundFinalists(sql, roundId, ranked[0].id, ranked[1].id);
    this.setPhase("FINALE");
  }

  private finishRound() {
    const sql = this.sqlFn;
    const roundId = this.currentRoundId;
    if (!roundId) return;
    const round = db.getRound(sql, roundId)!;
    const answers = db.listAnswers(sql, roundId);
    const n = answers.length;
    const byId = new Map(answers.map((a) => [a.id, a]));

    const roundAnswers: RoundAnswerInput[] = answers.map((a) => ({
      id: a.id,
      authorId: a.player_id,
      wins: a.wins,
      comparisons: a.comparisons,
      submittedAt: a.submitted_at,
    }));

    const finalistIds: [string, string] | undefined =
      round.finalist_a && round.finalist_b ? [round.finalist_a, round.finalist_b] : undefined;
    const finaleVotes = finalistIds ? db.countFinaleVotes(sql, roundId) : undefined;
    const votesCastByVoter = n >= 3 ? db.countNonSkipVotesByVoter(sql, roundId) : {};

    const result = scoreRound({
      roundSeed: roundId,
      answers: roundAnswers,
      finalistIds,
      finaleVotes,
      votesCastByVoter,
      pairsPerVoter: this.settings.pairsPerVoter,
    });

    const breakdowns = new Map<string, Record<string, number>>();
    for (const ev of result.events) {
      db.insertScoreEvent(sql, roundId, ev.playerId, ev.kind, ev.points);
      db.addPlayerScore(sql, ev.playerId, ev.points);
      const b = breakdowns.get(ev.playerId) ?? {};
      b[ev.kind] = (b[ev.kind] ?? 0) + ev.points;
      breakdowns.set(ev.playerId, b);
    }
    for (const winnerId of new Set(result.winnerPlayerIds)) db.incrementRoundsWon(sql, winnerId);

    db.completeRound(sql, roundId, {
      endedAt: Date.now(),
      status: n === 0 ? "void" : "complete",
      finalistA: round.finalist_a ?? undefined,
      finalistB: round.finalist_b ?? undefined,
      winnerIds: result.winnerPlayerIds,
    });

    const toResultAnswer = (id: string): RoundResultAnswer => {
      const a = byId.get(id)!;
      const player = db.getPlayer(sql, a.player_id);
      return {
        id: a.id,
        text: a.text,
        authorId: a.player_id,
        authorNickname: player?.nickname ?? "?",
        winRate: a.comparisons > 0 ? qualifyingScore(a.wins, a.comparisons) : 0,
      };
    };

    const results: RoundResults =
      n === 0
        ? { void: true }
        : n === 1
          ? { walkover: true, winnerIds: result.winnerPlayerIds }
          : {
              winnerIds: result.winnerPlayerIds,
              finaleVoteSplit: finaleVotes,
              finalists: finalistIds
                ? { a: toResultAnswer(finalistIds[0]), b: toResultAnswer(finalistIds[1]) }
                : undefined,
              topAnswers: rankAnswers(roundAnswers, roundId)
                .slice(0, 5)
                .map((ra) => toResultAnswer(ra.id)),
            };

    this.lastResults = results;
    db.setMeta(sql, "lastResults", results);

    const summaries = new Map<string, PlayerRoundSummary>();
    const leaderboard = db.listLeaderboard(sql);
    for (const [playerId, breakdown] of breakdowns) {
      const points = Object.values(breakdown).reduce((a, b) => a + b, 0);
      const answer = answers.find((a) => a.player_id === playerId);
      summaries.set(playerId, {
        points,
        breakdown,
        answerWinRate: answer && answer.comparisons > 0 ? qualifyingScore(answer.wins, answer.comparisons) : undefined,
        newRank: leaderboard.findIndex((p) => p.id === playerId) + 1,
      });
    }
    this.lastRoundSummaries = summaries;
    db.setMeta(sql, "lastRoundSummaries", Object.fromEntries(summaries));

    this.setPhase("RESULTS");
  }

  // --- pairwise voting -----------------------------------------------------

  private offerPairsToAllVoters() {
    for (const c of this.getConnections<ConnState>("player")) this.offerNextPair(c);
  }

  private offerNextPair(connection: Connection) {
    const st = connection.state as ConnState | null;
    if (this.phase !== "VOTE" || !this.currentRoundId || !this.pairingState || !st?.playerId) return;
    const sql = this.sqlFn;
    const roundId = this.currentRoundId;
    const voterId = st.playerId;

    const open = db.getOpenPair(sql, roundId, voterId);
    if (open) {
      this.send(connection, this.toPairOffer(open, sql));
      return;
    }

    const answers = db.listAnswers(sql, roundId);
    const seen = this.seenPairs.get(voterId) ?? new Set<string>();
    const next = nextPair(
      answers.map((a) => ({ id: a.id, authorId: a.player_id })),
      voterId,
      seen,
      this.pairingState,
      this.settings.pairsPerVoter,
    );
    if (!next) {
      this.send(connection, { type: "pair.done" });
      return;
    }
    const pairId = crypto.randomUUID();
    db.insertPair(sql, { id: pairId, roundId, voterId, answerL: next.left, answerR: next.right, shownAt: Date.now() });
    seen.add(pairKey(next.left, next.right));
    this.seenPairs.set(voterId, seen);
    this.send(connection, this.toPairOffer(db.getPair(sql, pairId)!, sql));
  }

  private toPairOffer(row: db.PairRow, sql: db.SqlFn): PairOffer {
    const left = db.getAnswerById(sql, row.answer_l)!;
    const right = db.getAnswerById(sql, row.answer_r)!;
    const seenCount = this.seenPairs.get(row.voter_id)?.size ?? 0;
    const eligibleCount = db.listAnswers(sql, row.round_id).filter((a) => a.player_id !== row.voter_id).length;
    return {
      type: "pair.offer",
      pairId: row.id,
      left: { id: left.id, text: left.text },
      right: { id: right.id, text: right.text },
      index: seenCount,
      cap: pairCap(eligibleCount, this.settings.pairsPerVoter),
    };
  }

  // --- early advance ---------------------------------------------------------

  private connectedPlayerIds(): Set<string> {
    const ids = new Set<string>();
    for (const c of this.getConnections<ConnState>("player")) {
      const st = c.state as ConnState | null;
      if (st?.playerId) ids.add(st.playerId);
    }
    return ids;
  }

  private maybeEarlyAdvance() {
    if (this.phase === "ANSWER") this.maybeEarlyAdvanceAnswer();
    else if (this.phase === "VOTE") this.maybeEarlyAdvanceVote();
    else if (this.phase === "FINALE") this.maybeEarlyAdvanceFinale();
  }

  private maybeEarlyAdvanceAnswer() {
    const sql = this.sqlFn;
    const roundId = this.currentRoundId;
    if (!roundId) return;
    const connected = this.connectedPlayerIds();
    if (connected.size === 0) return;
    const answers = db.listAnswers(sql, roundId);
    const answered = new Set(answers.map((a) => a.player_id));
    const passed = new Set(db.listPassedPlayerIds(sql, roundId));
    const allResolved = [...connected].every((id) => answered.has(id) || passed.has(id));
    if (!allResolved || answered.size < 2) return;

    const graceTarget = Date.now() + GRACE_MS;
    if (this.phaseEndsAt === null || graceTarget < this.phaseEndsAt) {
      this.phaseEndsAt = graceTarget;
      db.setMeta(sql, "phaseEndsAt", this.phaseEndsAt);
      db.setMeta(sql, "alarmPurpose", "phase");
      void this.ctx.storage.setAlarm(this.phaseEndsAt);
    }
  }

  private maybeEarlyAdvanceVote() {
    const sql = this.sqlFn;
    const roundId = this.currentRoundId;
    if (!roundId || !this.pairingState) return;
    const connected = this.connectedPlayerIds();
    if (connected.size === 0) return;
    const answers = db.listAnswers(sql, roundId);
    for (const voterId of connected) {
      const eligibleCount = answers.filter((a) => a.player_id !== voterId).length;
      const cap = pairCap(eligibleCount, this.settings.pairsPerVoter);
      const seenCount = this.seenPairs.get(voterId)?.size ?? 0;
      // "Shown" their cap-th pair isn't "done" until they've also voted on it
      // (no pair left open) — otherwise the voter who just got their last
      // offer looks finished before they've actually cast that vote.
      const hasOpenPair = db.getOpenPair(sql, roundId, voterId) !== undefined;
      if (hasOpenPair || seenCount < cap) return;
    }
    this.finishVotePhase();
  }

  private maybeEarlyAdvanceFinale() {
    const sql = this.sqlFn;
    const roundId = this.currentRoundId;
    if (!roundId) return;
    const round = db.getRound(sql, roundId)!;
    const eligible = [...this.connectedPlayerIds()].filter((id) => {
      const answer = db.getAnswerByPlayer(sql, roundId, id);
      return !(answer && (answer.id === round.finalist_a || answer.id === round.finalist_b));
    });
    if (eligible.length === 0) return;
    if (eligible.every((id) => db.hasFinaleVoted(sql, roundId, id))) this.finishRound();
  }

  // --- state broadcasting ---------------------------------------------------

  private countConnectedPlayers(): number {
    return this.connectedPlayerIds().size;
  }

  private buildLeaderboard(sql: db.SqlFn, mode: "top" | "player", playerId?: string): LeaderRow[] {
    const all = db.listLeaderboard(sql);
    const toRow = (p: db.PlayerRow, i: number): LeaderRow => ({
      playerId: p.id,
      nickname: p.nickname,
      score: p.score,
      roundsWon: p.rounds_won,
      rank: i + 1,
    });
    if (mode === "top") return all.slice(0, 10).map(toRow);
    const top3 = all.slice(0, 3).map(toRow);
    const idx = all.findIndex((p) => p.id === playerId);
    if (idx === -1 || idx < 3) return top3;
    return [...top3, toRow(all[idx], idx)];
  }

  private buildHost(sql: db.SqlFn): State["host"] {
    const libraries = getLibraries(this.libraryIds);
    const prompts = mergedPrompts(libraries);
    const used = new Set(db.listUsedPromptIds(sql));
    const remaining = prompts.filter((p) => !used.has(p.id)).length;
    const connectedPlayerIds = new Set(
      [...this.getConnections<ConnState>()]
        .filter((c) => c.state && c.state.role === "player" && c.state.playerId)
        .map((c) => c.state!.playerId!),
    );
    return {
      libraryIds: this.libraryIds,
      libraryNames: libraries.map((l) => l.name),
      promptPreview: this.promptPreview ?? undefined,
      settings: this.settings,
      remainingPrompts: remaining,
      players: db.listActivePlayers(sql).map((p) => ({
        id: p.id,
        nickname: p.nickname,
        score: p.score,
        connected: connectedPlayerIds.has(p.id),
      })),
    };
  }

  private buildMe(sql: db.SqlFn, playerId: string): State["me"] | undefined {
    const player = db.getPlayer(sql, playerId);
    if (!player) return undefined;
    const all = db.listLeaderboard(sql);
    const rankIdx = all.findIndex((p) => p.id === playerId);

    let canVoteFinale = this.phase === "FINALE";
    if (canVoteFinale && this.currentRoundId) {
      const round = db.getRound(sql, this.currentRoundId);
      const answer = db.getAnswerByPlayer(sql, this.currentRoundId, playerId);
      // Finalists don't get to vote on their own finale.
      if (round && answer && (answer.id === round.finalist_a || answer.id === round.finalist_b)) {
        canVoteFinale = false;
      }
    }

    const me: State["me"] = {
      nickname: player.nickname,
      score: player.score,
      rank: rankIdx === -1 ? undefined : rankIdx + 1,
      canAnswer: this.phase === "ANSWER",
      canVote: this.phase === "VOTE" || canVoteFinale,
    };
    if (this.phase === "ANSWER" && this.currentRoundId) {
      const answer = db.getAnswerByPlayer(sql, this.currentRoundId, playerId);
      me.answered = !!answer;
      me.myAnswer = answer?.text;
      me.passed = db.hasPassed(sql, this.currentRoundId, playerId);
    }
    if (this.phase === "FINALE" && this.currentRoundId) {
      me.finaleVote = db.getFinaleVoteChoice(sql, this.currentRoundId, playerId);
    }
    if (this.phase === "RESULTS") {
      me.lastRound = this.lastRoundSummaries.get(playerId);
    }
    return me;
  }

  private buildStateFor(connection: Connection): State {
    const sql = this.sqlFn;
    const st = (connection.state ?? { role: "player" }) as ConnState;
    const out: State = {
      type: "state",
      serverNow: Date.now(),
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt ?? undefined,
      playerCount: this.countConnectedPlayers(),
      totalRounds: this.settings.numRounds,
    };

    if (this.currentRoundId) {
      const round = db.getRound(sql, this.currentRoundId)!;
      out.round = { id: round.id, number: round.number, prompt: round.prompt_text };
      if (this.phase === "ANSWER") {
        out.round.answerCount = db.listAnswers(sql, this.currentRoundId).length;
      }
      if ((this.phase === "FINALE" || this.phase === "RESULTS") && round.finalist_a && round.finalist_b) {
        const a = db.getAnswerById(sql, round.finalist_a);
        const b = db.getAnswerById(sql, round.finalist_b);
        if (a && b) out.round.finalists = { a: { id: a.id, text: a.text }, b: { id: b.id, text: b.text } };
      }
      if (this.phase === "RESULTS" && this.lastResults) out.round.results = this.lastResults;
    }

    if (st.role === "host" || st.role === "display") {
      out.leaderboard = this.buildLeaderboard(sql, "top");
    }
    if (st.role === "host") out.host = this.buildHost(sql);
    if (st.role === "player" && st.playerId) {
      out.leaderboard = this.buildLeaderboard(sql, "player", st.playerId);
      out.me = this.buildMe(sql, st.playerId);
    }

    return out;
  }

  private send(connection: Connection, msg: ServerMessage) {
    connection.send(JSON.stringify(msg));
  }

  private sendTo(roles: Role[], msg: ServerMessage) {
    for (const role of roles) for (const c of this.getConnections<ConnState>(role)) this.send(c, msg);
  }

  private sendError(connection: Connection, code: ErrorCode, message: string, msgId?: string) {
    this.send(connection, { type: "error", code, message, msgId });
  }

  private sendStateTo(connection: Connection) {
    this.send(connection, this.buildStateFor(connection));
  }

  private broadcastState() {
    for (const connection of this.getConnections<ConnState>()) this.sendStateTo(connection);
  }

  /** Coalesces bursts of progress updates (every answer/vote) into one send per ~250ms (SPEC §7.2). */
  private broadcastProgress() {
    if (this.progressTimer !== null) return;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      this.sendProgressNow();
    }, PROGRESS_COALESCE_MS);
  }

  private sendProgressNow() {
    if (!this.currentRoundId) return;
    const sql = this.sqlFn;
    const eligible = this.countConnectedPlayers();
    let progress: Progress;
    if (this.phase === "ANSWER") {
      progress = {
        type: "progress",
        answered: db.listAnswers(sql, this.currentRoundId).length,
        passed: db.countPasses(sql, this.currentRoundId),
        eligible,
      };
    } else if (this.phase === "VOTE") {
      const byVoter = db.countNonSkipVotesByVoter(sql, this.currentRoundId);
      progress = {
        type: "progress",
        votesCast: Object.values(byVoter).reduce((a, b) => a + b, 0),
        eligible,
      };
    } else if (this.phase === "FINALE") {
      progress = { type: "progress", finaleVotes: db.countFinaleVoters(sql, this.currentRoundId), eligible };
    } else {
      return;
    }
    this.sendTo(["host", "display"], progress);
  }
}
