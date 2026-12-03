export type SqlFn = <T = Record<string, string | number | boolean | null>>(
  strings: TemplateStringsArray,
  ...values: (string | number | boolean | null)[]
) => T[];

export function runMigrations(sql: SqlFn): void {
  sql`CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`;

  sql`CREATE TABLE IF NOT EXISTS players (
    id         TEXT PRIMARY KEY,
    nickname   TEXT NOT NULL,
    nick_key   TEXT NOT NULL UNIQUE,
    joined_at  INTEGER NOT NULL,
    score      INTEGER NOT NULL DEFAULT 0,
    rounds_won INTEGER NOT NULL DEFAULT 0,
    kicked     INTEGER NOT NULL DEFAULT 0
  )`;

  sql`CREATE TABLE IF NOT EXISTS rounds (
    id           TEXT PRIMARY KEY,
    number       INTEGER NOT NULL,
    prompt_id    TEXT NOT NULL,
    prompt_text  TEXT NOT NULL,
    status       TEXT NOT NULL,
    started_at   INTEGER NOT NULL,
    ended_at     INTEGER,
    finalists    TEXT,
    winner_ids   TEXT
  )`;

  sql`CREATE TABLE IF NOT EXISTS answers (
    id           TEXT PRIMARY KEY,
    round_id     TEXT NOT NULL,
    player_id    TEXT NOT NULL,
    text         TEXT NOT NULL,
    submitted_at INTEGER NOT NULL,
    wins         INTEGER NOT NULL DEFAULT 0,
    comparisons  INTEGER NOT NULL DEFAULT 0,
    UNIQUE (round_id, player_id)
  )`;

  sql`CREATE TABLE IF NOT EXISTS answer_passes (
    round_id   TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    passed_at  INTEGER NOT NULL,
    PRIMARY KEY (round_id, player_id)
  )`;

  sql`CREATE TABLE IF NOT EXISTS vote_groups (
    id        TEXT PRIMARY KEY,
    round_id  TEXT NOT NULL,
    voter_id  TEXT NOT NULL,
    answers   TEXT NOT NULL,
    choice    TEXT,
    shown_at  INTEGER NOT NULL,
    voted_at  INTEGER
  )`;
  sql`CREATE INDEX IF NOT EXISTS vote_groups_voter ON vote_groups (round_id, voter_id)`;

  sql`CREATE TABLE IF NOT EXISTS finale_votes (
    round_id  TEXT NOT NULL,
    voter_id  TEXT NOT NULL,
    choice    TEXT NOT NULL,
    voted_at  INTEGER NOT NULL,
    PRIMARY KEY (round_id, voter_id)
  )`;

  sql`CREATE TABLE IF NOT EXISTS score_events (
    round_id  TEXT NOT NULL,
    player_id TEXT NOT NULL,
    kind      TEXT NOT NULL,
    points    INTEGER NOT NULL,
    PRIMARY KEY (round_id, player_id, kind)
  )`;

  sql`CREATE TABLE IF NOT EXISTS used_prompts (
    prompt_id TEXT PRIMARY KEY
  )`;
}

// --- meta ------------------------------------------------------------------

export function getMeta(sql: SqlFn, key: string): string | undefined {
  return sql<{ value: string }>`SELECT value FROM meta WHERE key = ${key}`[0]?.value;
}

export function setMeta(sql: SqlFn, key: string, value: unknown): void {
  const json = JSON.stringify(value);
  sql`INSERT INTO meta (key, value) VALUES (${key}, ${json})
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
}

export function getMetaJSON<T>(sql: SqlFn, key: string): T | undefined {
  const raw = getMeta(sql, key);
  return raw === undefined ? undefined : (JSON.parse(raw) as T);
}

// --- players -----------------------------------------------------------

export type PlayerRow = {
  id: string;
  nickname: string;
  nick_key: string;
  joined_at: number;
  score: number;
  rounds_won: number;
  kicked: number;
};

export function insertPlayer(
  sql: SqlFn,
  player: { id: string; nickname: string; nickKey: string; joinedAt: number },
): void {
  sql`INSERT INTO players (id, nickname, nick_key, joined_at)
      VALUES (${player.id}, ${player.nickname}, ${player.nickKey}, ${player.joinedAt})`;
}

export function getPlayer(sql: SqlFn, id: string): PlayerRow | undefined {
  return sql<PlayerRow>`SELECT * FROM players WHERE id = ${id}`[0];
}

export function getPlayerByNickKey(sql: SqlFn, nickKey: string): PlayerRow | undefined {
  return sql<PlayerRow>`SELECT * FROM players WHERE nick_key = ${nickKey}`[0];
}

export function listActivePlayers(sql: SqlFn): PlayerRow[] {
  return sql<PlayerRow>`SELECT * FROM players WHERE kicked = 0 ORDER BY joined_at ASC`;
}

export function setPlayerKicked(sql: SqlFn, id: string): void {
  sql`UPDATE players SET kicked = 1 WHERE id = ${id}`;
}

export function addPlayerScore(sql: SqlFn, id: string, points: number): void {
  sql`UPDATE players SET score = score + ${points} WHERE id = ${id}`;
}

export function incrementRoundsWon(sql: SqlFn, id: string): void {
  sql`UPDATE players SET rounds_won = rounds_won + 1 WHERE id = ${id}`;
}

export function listLeaderboard(sql: SqlFn): PlayerRow[] {
  return sql<PlayerRow>`SELECT * FROM players WHERE kicked = 0
      ORDER BY score DESC, rounds_won DESC, joined_at ASC`;
}

// --- rounds ------------------------------------------------------------

export type RoundRow = {
  id: string;
  number: number;
  prompt_id: string;
  prompt_text: string;
  status: "active" | "complete" | "void";
  started_at: number;
  ended_at: number | null;
  finalists: string | null; // JSON array of answer ids
  winner_ids: string | null;
};

export function getRoundFinalists(round: RoundRow): string[] {
  return round.finalists ? (JSON.parse(round.finalists) as string[]) : [];
}

export function insertRound(
  sql: SqlFn,
  round: { id: string; number: number; promptId: string; promptText: string; startedAt: number },
): void {
  sql`INSERT INTO rounds (id, number, prompt_id, prompt_text, status, started_at)
      VALUES (${round.id}, ${round.number}, ${round.promptId}, ${round.promptText}, 'active', ${round.startedAt})`;
}

export function getRound(sql: SqlFn, id: string): RoundRow | undefined {
  return sql<RoundRow>`SELECT * FROM rounds WHERE id = ${id}`[0];
}

export function countRounds(sql: SqlFn): number {
  return sql<{ n: number }>`SELECT COUNT(*) as n FROM rounds`[0].n;
}

export function setRoundFinalists(sql: SqlFn, id: string, finalistIds: string[]): void {
  sql`UPDATE rounds SET finalists = ${JSON.stringify(finalistIds)} WHERE id = ${id}`;
}

export function completeRound(
  sql: SqlFn,
  id: string,
  data: {
    endedAt: number;
    status: "complete" | "void";
    finalistIds?: string[];
    winnerIds: string[];
  },
): void {
  sql`UPDATE rounds SET status = ${data.status}, ended_at = ${data.endedAt},
      finalists = ${data.finalistIds ? JSON.stringify(data.finalistIds) : null},
      winner_ids = ${JSON.stringify(data.winnerIds)}
      WHERE id = ${id}`;
}

// --- answers -------------------------------------------------------------

export type AnswerRow = {
  id: string;
  round_id: string;
  player_id: string;
  text: string;
  submitted_at: number;
  wins: number;
  comparisons: number;
};

export function getAnswerByPlayer(sql: SqlFn, roundId: string, playerId: string): AnswerRow | undefined {
  return sql<AnswerRow>`SELECT * FROM answers WHERE round_id = ${roundId} AND player_id = ${playerId}`[0];
}

/** Upsert on (round_id, player_id); returns the canonical row (id is stable across edits). */
export function upsertAnswer(
  sql: SqlFn,
  a: { id: string; roundId: string; playerId: string; text: string; submittedAt: number },
): AnswerRow {
  sql`INSERT INTO answers (id, round_id, player_id, text, submitted_at)
      VALUES (${a.id}, ${a.roundId}, ${a.playerId}, ${a.text}, ${a.submittedAt})
      ON CONFLICT(round_id, player_id) DO UPDATE SET text = excluded.text, submitted_at = excluded.submitted_at`;
  return getAnswerByPlayer(sql, a.roundId, a.playerId)!;
}

export function deleteAnswerByPlayer(sql: SqlFn, roundId: string, playerId: string): void {
  sql`DELETE FROM answers WHERE round_id = ${roundId} AND player_id = ${playerId}`;
}

export function listAnswers(sql: SqlFn, roundId: string): AnswerRow[] {
  return sql<AnswerRow>`SELECT * FROM answers WHERE round_id = ${roundId}`;
}

export function getAnswerById(sql: SqlFn, id: string): AnswerRow | undefined {
  return sql<AnswerRow>`SELECT * FROM answers WHERE id = ${id}`[0];
}

export function incrementAnswerWins(sql: SqlFn, answerId: string): void {
  sql`UPDATE answers SET wins = wins + 1 WHERE id = ${answerId}`;
}

export function incrementAnswerComparisons(sql: SqlFn, answerId: string): void {
  sql`UPDATE answers SET comparisons = comparisons + 1 WHERE id = ${answerId}`;
}

// --- answer passes -------------------------------------------------------

export function setPass(sql: SqlFn, roundId: string, playerId: string, passedAt: number): void {
  sql`INSERT INTO answer_passes (round_id, player_id, passed_at)
      VALUES (${roundId}, ${playerId}, ${passedAt})
      ON CONFLICT(round_id, player_id) DO UPDATE SET passed_at = excluded.passed_at`;
}

export function clearPass(sql: SqlFn, roundId: string, playerId: string): void {
  sql`DELETE FROM answer_passes WHERE round_id = ${roundId} AND player_id = ${playerId}`;
}

export function hasPassed(sql: SqlFn, roundId: string, playerId: string): boolean {
  return sql`SELECT 1 FROM answer_passes WHERE round_id = ${roundId} AND player_id = ${playerId}`.length > 0;
}

export function countPasses(sql: SqlFn, roundId: string): number {
  return sql<{ n: number }>`SELECT COUNT(*) as n FROM answer_passes WHERE round_id = ${roundId}`[0].n;
}

export function listPassedPlayerIds(sql: SqlFn, roundId: string): string[] {
  return sql<{ player_id: string }>`SELECT player_id FROM answer_passes WHERE round_id = ${roundId}`.map(
    (r) => r.player_id,
  );
}

// --- vote groups -----------------------------------------------------------

export type VoteGroupRow = {
  id: string;
  round_id: string;
  voter_id: string;
  answers: string; // JSON array of answer ids, in display order
  choice: string | null; // an answer id | 'skip' | null (open)
  shown_at: number;
  voted_at: number | null;
};

export function groupAnswerIds(row: VoteGroupRow): string[] {
  return JSON.parse(row.answers) as string[];
}

export function insertVoteGroup(
  sql: SqlFn,
  g: { id: string; roundId: string; voterId: string; answerIds: string[]; shownAt: number },
): void {
  sql`INSERT INTO vote_groups (id, round_id, voter_id, answers, shown_at)
      VALUES (${g.id}, ${g.roundId}, ${g.voterId}, ${JSON.stringify(g.answerIds)}, ${g.shownAt})`;
}

export function getOpenVoteGroup(sql: SqlFn, roundId: string, voterId: string): VoteGroupRow | undefined {
  return sql<VoteGroupRow>`SELECT * FROM vote_groups WHERE round_id = ${roundId} AND voter_id = ${voterId}
      AND choice IS NULL ORDER BY shown_at DESC LIMIT 1`[0];
}

export function getVoteGroup(sql: SqlFn, id: string): VoteGroupRow | undefined {
  return sql<VoteGroupRow>`SELECT * FROM vote_groups WHERE id = ${id}`[0];
}

export function voteGroup(sql: SqlFn, id: string, choice: string, votedAt: number): void {
  sql`UPDATE vote_groups SET choice = ${choice}, voted_at = ${votedAt} WHERE id = ${id}`;
}

export function listVoteGroupsForRound(sql: SqlFn, roundId: string): VoteGroupRow[] {
  return sql<VoteGroupRow>`SELECT * FROM vote_groups WHERE round_id = ${roundId}`;
}

export function countNonSkipVotesByVoter(sql: SqlFn, roundId: string): Record<string, number> {
  const rows = sql<{ voter_id: string; n: number }>`
      SELECT voter_id, COUNT(*) as n FROM vote_groups
      WHERE round_id = ${roundId} AND choice IS NOT NULL AND choice != 'skip'
      GROUP BY voter_id`;
  return Object.fromEntries(rows.map((r) => [r.voter_id, r.n]));
}

// --- finale votes --------------------------------------------------------

export function upsertFinaleVote(
  sql: SqlFn,
  roundId: string,
  voterId: string,
  choice: string,
  votedAt: number,
): void {
  sql`INSERT INTO finale_votes (round_id, voter_id, choice, voted_at)
      VALUES (${roundId}, ${voterId}, ${choice}, ${votedAt})
      ON CONFLICT(round_id, voter_id) DO UPDATE SET choice = excluded.choice, voted_at = excluded.voted_at`;
}

export function countFinaleVotes(sql: SqlFn, roundId: string): Record<string, number> {
  const rows = sql<{ choice: string; n: number }>`
      SELECT choice, COUNT(*) as n FROM finale_votes WHERE round_id = ${roundId} GROUP BY choice`;
  return Object.fromEntries(rows.map((r) => [r.choice, r.n]));
}

export function hasFinaleVoted(sql: SqlFn, roundId: string, voterId: string): boolean {
  return sql`SELECT 1 FROM finale_votes WHERE round_id = ${roundId} AND voter_id = ${voterId}`.length > 0;
}

export function getFinaleVoteChoice(sql: SqlFn, roundId: string, voterId: string): string | undefined {
  return sql<{ choice: string }>`SELECT choice FROM finale_votes WHERE round_id = ${roundId} AND voter_id = ${voterId}`[0]
    ?.choice;
}

export function countFinaleVoters(sql: SqlFn, roundId: string): number {
  return sql<{ n: number }>`SELECT COUNT(*) as n FROM finale_votes WHERE round_id = ${roundId}`[0].n;
}

// --- score events --------------------------------------------------------

export function insertScoreEvent(
  sql: SqlFn,
  roundId: string,
  playerId: string,
  kind: string,
  points: number,
): void {
  sql`INSERT INTO score_events (round_id, player_id, kind, points)
      VALUES (${roundId}, ${playerId}, ${kind}, ${points})
      ON CONFLICT(round_id, player_id, kind) DO NOTHING`;
}

export function listScoreEventsForRound(
  sql: SqlFn,
  roundId: string,
): { player_id: string; kind: string; points: number }[] {
  return sql`SELECT player_id, kind, points FROM score_events WHERE round_id = ${roundId}`;
}

// --- used prompts ----------------------------------------------------------

export function markPromptUsed(sql: SqlFn, promptId: string): void {
  sql`INSERT INTO used_prompts (prompt_id) VALUES (${promptId}) ON CONFLICT(prompt_id) DO NOTHING`;
}

export function listUsedPromptIds(sql: SqlFn): string[] {
  return sql<{ prompt_id: string }>`SELECT prompt_id FROM used_prompts`.map((r) => r.prompt_id);
}

export function clearUsedPrompts(sql: SqlFn): void {
  sql`DELETE FROM used_prompts`;
}
