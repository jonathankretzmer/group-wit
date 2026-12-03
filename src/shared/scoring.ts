export const QUAL_MAX = 100;
export const FINALIST_BONUS = 100;
export const FINALE_POOL = 300;
export const SWEEP_BONUS = 100;
export const WIN_BONUS = 50;
export const WALKOVER_POINTS = 100;
export const VOTE_POINTS = 2;

export type RankableAnswer = {
  id: string;
  wins: number;
  comparisons: number;
  submittedAt: number;
};

export type RoundAnswerInput = RankableAnswer & { authorId: string };

export type ScoreEventKind =
  | "qualifying"
  | "finalist"
  | "finale"
  | "sweep"
  | "win"
  | "walkover"
  | "votes";

export type ScoreEvent = { playerId: string; kind: ScoreEventKind; points: number };

/** Laplace-smoothed win rate (D6): (wins + 1) / (comparisons + 2). */
export function qualifyingScore(wins: number, comparisons: number): number {
  return (wins + 1) / (comparisons + 2);
}

export function computeAnswerQualifyingPoints(
  wins: number,
  comparisons: number,
  totalAnswers: number,
): number {
  if (totalAnswers === 2) return 0; // no qualifying phase for N=2
  if (comparisons === 0) return 0;
  return Math.round(QUAL_MAX * qualifyingScore(wins, comparisons));
}

export function computeFinaleSharePoints(voteShare: number): number {
  return Math.round(FINALE_POOL * voteShare);
}

export function computeVotePoints(votesCast: number, groupsPerVoter: number): number {
  return VOTE_POINTS * Math.min(votesCast, groupsPerVoter);
}

/** Deterministic per-round, order-independent of input order (FNV-1a). */
function seededHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededTieBreak(idA: string, idB: string, roundSeed: string): number {
  return seededHash(`${roundSeed}:${idA}`) - seededHash(`${roundSeed}:${idB}`);
}

/**
 * Ranking tie-breaks (§5.2, D16), in order: higher qualifying score, earlier
 * `submittedAt` (quicker answer wins), more comparisons, then a deterministic
 * shuffle seeded by `roundSeed` (normally the round id).
 */
export function compareForRanking<T extends RankableAnswer>(
  a: T,
  b: T,
  roundSeed: string,
): number {
  const scoreA = qualifyingScore(a.wins, a.comparisons);
  const scoreB = qualifyingScore(b.wins, b.comparisons);
  if (scoreA !== scoreB) return scoreB - scoreA;
  if (a.submittedAt !== b.submittedAt) return a.submittedAt - b.submittedAt;
  if (a.comparisons !== b.comparisons) return b.comparisons - a.comparisons;
  return seededTieBreak(a.id, b.id, roundSeed);
}

export function rankAnswers<T extends RankableAnswer>(answers: T[], roundSeed: string): T[] {
  return [...answers].sort((a, b) => compareForRanking(a, b, roundSeed));
}

export type FinaleResult = {
  winnerIds: string[];
  voteSplit: Record<string, number>;
};

/**
 * Finale winner (§5.3), generalized to any number of finalists: most finale
 * votes; tie -> higher qualifying score; tie -> earlier `submittedAt`; tie on
 * every criterion (an exact dead heat) -> co-winners, among however many
 * finalists remain tied. `votes` is empty when no finale ran or nobody
 * voted, which falls straight through to the qualifying-score tie-break
 * (D27) — the same code path either way.
 */
export function decideGroupWinner(
  finalists: RoundAnswerInput[],
  votes: Record<string, number>,
): FinaleResult {
  const voteSplit = votes;
  let candidates = finalists;

  const total = Object.values(votes).reduce((a, b) => a + b, 0);
  if (total > 0) {
    const maxVotes = Math.max(...candidates.map((f) => votes[f.id] ?? 0));
    candidates = candidates.filter((f) => (votes[f.id] ?? 0) === maxVotes);
  }

  if (candidates.length > 1) {
    const maxScore = Math.max(...candidates.map((f) => qualifyingScore(f.wins, f.comparisons)));
    candidates = candidates.filter((f) => qualifyingScore(f.wins, f.comparisons) === maxScore);
  }

  if (candidates.length > 1) {
    const minSubmitted = Math.min(...candidates.map((f) => f.submittedAt));
    candidates = candidates.filter((f) => f.submittedAt === minSubmitted);
  }

  return { winnerIds: candidates.map((f) => f.authorId), voteSplit };
}

export type ScoreRoundInput = {
  roundSeed: string;
  answers: RoundAnswerInput[];
  /** Answer ids of the finalists (up to votingGroupSize). Omit to let scoring rank and pick them (N=2 case). */
  finalistIds?: string[];
  /** answerId -> finale vote count. Empty/omitted when no finale ran or nobody voted (D27). */
  finaleVotes?: Record<string, number>;
  /** playerId -> non-skip group votes cast this round. */
  votesCastByVoter: Record<string, number>;
  groupsPerVoter: number;
};

export type ScoreRoundResult = {
  events: ScoreEvent[];
  winnerPlayerIds: string[];
  finalistPlayerIds: string[];
};

/** Pure per-round scoring (§6). Given correct phase-aware inputs; no DB/DO access. */
export function scoreRound(input: ScoreRoundInput): ScoreRoundResult {
  const { answers, roundSeed, groupsPerVoter } = input;
  const n = answers.length;

  if (n === 0) {
    return { events: [], winnerPlayerIds: [], finalistPlayerIds: [] };
  }

  if (n === 1) {
    const only = answers[0];
    return {
      events: [{ playerId: only.authorId, kind: "walkover", points: WALKOVER_POINTS }],
      winnerPlayerIds: [only.authorId],
      finalistPlayerIds: [only.authorId],
    };
  }

  const events: ScoreEvent[] = [];

  for (const [playerId, votesCast] of Object.entries(input.votesCastByVoter)) {
    const points = computeVotePoints(votesCast, groupsPerVoter);
    if (points > 0) events.push({ playerId, kind: "votes", points });
  }

  if (n >= 3) {
    for (const a of answers) {
      const points = computeAnswerQualifyingPoints(a.wins, a.comparisons, n);
      if (points > 0) events.push({ playerId: a.authorId, kind: "qualifying", points });
    }
  }

  const byId = new Map(answers.map((a) => [a.id, a]));
  const finalists: RoundAnswerInput[] = input.finalistIds
    ? input.finalistIds.map((id) => byId.get(id)!)
    : rankAnswers(answers, roundSeed).slice(0, 2);

  for (const f of finalists) {
    events.push({ playerId: f.authorId, kind: "finalist", points: FINALIST_BONUS });
  }

  const finaleVotes = input.finaleVotes ?? {};
  const totalFinaleVotes = Object.values(finaleVotes).reduce((a, b) => a + b, 0);

  if (totalFinaleVotes > 0) {
    for (const f of finalists) {
      const votes = finaleVotes[f.id] ?? 0;
      const points = computeFinaleSharePoints(votes / totalFinaleVotes);
      if (points > 0) events.push({ playerId: f.authorId, kind: "finale", points });
    }

    if (totalFinaleVotes >= 3) {
      for (const f of finalists) {
        if ((finaleVotes[f.id] ?? 0) === totalFinaleVotes) {
          events.push({ playerId: f.authorId, kind: "sweep", points: SWEEP_BONUS });
        }
      }
    }
  }

  const finale = decideGroupWinner(finalists, finaleVotes);
  for (const winnerAuthorId of finale.winnerIds) {
    events.push({ playerId: winnerAuthorId, kind: "win", points: WIN_BONUS });
  }

  return {
    events,
    winnerPlayerIds: finale.winnerIds,
    finalistPlayerIds: finalists.map((f) => f.authorId),
  };
}
