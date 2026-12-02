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

export function computeVotePoints(votesCast: number, pairsPerVoter: number): number {
  return VOTE_POINTS * Math.min(votesCast, pairsPerVoter);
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
  voteSplit: { a: number; b: number };
};

/**
 * Finale winner (§5.3): more votes; tie -> higher qualifying score; tie ->
 * earlier `submittedAt`; exact dead heat -> co-winners.
 */
export function decideFinaleWinner(
  finalistA: RoundAnswerInput,
  finalistB: RoundAnswerInput,
  votesA: number,
  votesB: number,
): FinaleResult {
  const voteSplit = { a: votesA, b: votesB };
  if (votesA !== votesB) {
    return { winnerIds: [votesA > votesB ? finalistA.authorId : finalistB.authorId], voteSplit };
  }

  const scoreA = qualifyingScore(finalistA.wins, finalistA.comparisons);
  const scoreB = qualifyingScore(finalistB.wins, finalistB.comparisons);
  if (scoreA !== scoreB) {
    return { winnerIds: [scoreA > scoreB ? finalistA.authorId : finalistB.authorId], voteSplit };
  }

  if (finalistA.submittedAt !== finalistB.submittedAt) {
    return {
      winnerIds: [
        finalistA.submittedAt < finalistB.submittedAt ? finalistA.authorId : finalistB.authorId,
      ],
      voteSplit,
    };
  }

  return { winnerIds: [finalistA.authorId, finalistB.authorId], voteSplit };
}

export type ScoreRoundInput = {
  roundSeed: string;
  answers: RoundAnswerInput[];
  /** Answer ids of the two finalists. Omit to let scoring rank and pick them (N=2 case). */
  finalistIds?: [string, string];
  finaleVotes?: { a: number; b: number };
  /** playerId -> non-skip pairwise votes cast this round. */
  votesCastByVoter: Record<string, number>;
  pairsPerVoter: number;
};

export type ScoreRoundResult = {
  events: ScoreEvent[];
  winnerPlayerIds: string[];
  finalistPlayerIds: string[];
};

/** Pure per-round scoring (§6). Given correct phase-aware inputs; no DB/DO access. */
export function scoreRound(input: ScoreRoundInput): ScoreRoundResult {
  const { answers, roundSeed, pairsPerVoter } = input;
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
    const points = computeVotePoints(votesCast, pairsPerVoter);
    if (points > 0) events.push({ playerId, kind: "votes", points });
  }

  if (n >= 3) {
    for (const a of answers) {
      const points = computeAnswerQualifyingPoints(a.wins, a.comparisons, n);
      if (points > 0) events.push({ playerId: a.authorId, kind: "qualifying", points });
    }
  }

  const [finA, finB] = input.finalistIds
    ? (input.finalistIds.map((id) => answers.find((a) => a.id === id)!) as [
        RoundAnswerInput,
        RoundAnswerInput,
      ])
    : (rankAnswers(answers, roundSeed).slice(0, 2) as [RoundAnswerInput, RoundAnswerInput]);

  events.push({ playerId: finA.authorId, kind: "finalist", points: FINALIST_BONUS });
  events.push({ playerId: finB.authorId, kind: "finalist", points: FINALIST_BONUS });

  const votesA = input.finaleVotes?.a ?? 0;
  const votesB = input.finaleVotes?.b ?? 0;
  const totalFinaleVotes = votesA + votesB;

  if (totalFinaleVotes > 0) {
    const pointsA = computeFinaleSharePoints(votesA / totalFinaleVotes);
    const pointsB = computeFinaleSharePoints(votesB / totalFinaleVotes);
    if (pointsA > 0) events.push({ playerId: finA.authorId, kind: "finale", points: pointsA });
    if (pointsB > 0) events.push({ playerId: finB.authorId, kind: "finale", points: pointsB });

    if (totalFinaleVotes >= 3) {
      if (votesA === totalFinaleVotes) {
        events.push({ playerId: finA.authorId, kind: "sweep", points: SWEEP_BONUS });
      }
      if (votesB === totalFinaleVotes) {
        events.push({ playerId: finB.authorId, kind: "sweep", points: SWEEP_BONUS });
      }
    }
  }

  const finale = decideFinaleWinner(finA, finB, votesA, votesB);
  for (const winnerAuthorId of finale.winnerIds) {
    events.push({ playerId: winnerAuthorId, kind: "win", points: WIN_BONUS });
  }

  return {
    events,
    winnerPlayerIds: finale.winnerIds,
    finalistPlayerIds: [finA.authorId, finB.authorId],
  };
}
