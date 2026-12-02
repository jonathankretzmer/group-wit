import { describe, expect, it } from "vitest";
import {
  FINALIST_BONUS,
  SWEEP_BONUS,
  WALKOVER_POINTS,
  WIN_BONUS,
  computeAnswerQualifyingPoints,
  computeVotePoints,
  decideFinaleWinner,
  qualifyingScore,
  rankAnswers,
  scoreRound,
} from "./scoring";

describe("qualifyingScore", () => {
  it("applies Laplace smoothing (D6)", () => {
    expect(qualifyingScore(0, 0)).toBeCloseTo(0.5);
    expect(qualifyingScore(1, 1)).toBeCloseTo(2 / 3);
    expect(qualifyingScore(3, 3)).toBeCloseTo(4 / 5);
  });
});

describe("computeAnswerQualifyingPoints", () => {
  it("rounds 100 x score", () => {
    expect(computeAnswerQualifyingPoints(1, 1, 5)).toBe(67);
  });
  it("is 0 for 0 comparisons", () => {
    expect(computeAnswerQualifyingPoints(0, 0, 5)).toBe(0);
  });
  it("is 0 when N === 2 (no qualifying phase)", () => {
    expect(computeAnswerQualifyingPoints(5, 5, 2)).toBe(0);
  });
});

describe("computeVotePoints", () => {
  it("awards 2 points per vote, capped at pairsPerVoter", () => {
    expect(computeVotePoints(5, 8)).toBe(10);
    expect(computeVotePoints(12, 8)).toBe(16);
  });
});

describe("rankAnswers tie-breaks (D16)", () => {
  it("breaks a score tie by earlier submission", () => {
    const answers = [
      { id: "a", authorId: "p-a", wins: 2, comparisons: 2, submittedAt: 200 },
      { id: "b", authorId: "p-b", wins: 2, comparisons: 2, submittedAt: 100 },
    ];
    expect(rankAnswers(answers, "round-1")[0].id).toBe("b");
  });

  it("falls back to more comparisons when score and submittedAt tie", () => {
    const answers = [
      { id: "a", authorId: "p-a", wins: 1, comparisons: 1, submittedAt: 100 }, // score 2/3
      { id: "b", authorId: "p-b", wins: 3, comparisons: 4, submittedAt: 100 }, // score 2/3
    ];
    expect(rankAnswers(answers, "round-1")[0].id).toBe("b");
  });

  it("is deterministic for an exact dead heat given the same seed", () => {
    const answers = [
      { id: "a", authorId: "p-a", wins: 1, comparisons: 1, submittedAt: 100 },
      { id: "b", authorId: "p-b", wins: 1, comparisons: 1, submittedAt: 100 },
    ];
    const first = rankAnswers(answers, "round-1").map((a) => a.id);
    const second = rankAnswers(answers, "round-1").map((a) => a.id);
    expect(second).toEqual(first);
  });
});

describe("decideFinaleWinner (§5.3)", () => {
  it("picks the finalist with more finale votes", () => {
    const a = { id: "a", authorId: "p-a", wins: 0, comparisons: 0, submittedAt: 100 };
    const b = { id: "b", authorId: "p-b", wins: 0, comparisons: 0, submittedAt: 100 };
    expect(decideFinaleWinner(a, b, 10, 4).winnerIds).toEqual(["p-a"]);
  });

  it("breaks a vote tie by higher qualifying score", () => {
    const a = { id: "a", authorId: "p-a", wins: 5, comparisons: 5, submittedAt: 100 };
    const b = { id: "b", authorId: "p-b", wins: 1, comparisons: 5, submittedAt: 100 };
    expect(decideFinaleWinner(a, b, 3, 3).winnerIds).toEqual(["p-a"]);
  });

  it("breaks a score tie by earlier submission", () => {
    const a = { id: "a", authorId: "p-a", wins: 2, comparisons: 2, submittedAt: 50 };
    const b = { id: "b", authorId: "p-b", wins: 2, comparisons: 2, submittedAt: 150 };
    expect(decideFinaleWinner(a, b, 0, 0).winnerIds).toEqual(["p-a"]);
  });

  it("declares co-winners on an exact dead heat", () => {
    const a = { id: "a", authorId: "p-a", wins: 2, comparisons: 2, submittedAt: 100 };
    const b = { id: "b", authorId: "p-b", wins: 2, comparisons: 2, submittedAt: 100 };
    expect(decideFinaleWinner(a, b, 5, 5).winnerIds.sort()).toEqual(["p-a", "p-b"]);
  });
});

describe("scoreRound (§5-6 edge cases)", () => {
  it("N=0: void, no events", () => {
    const result = scoreRound({ roundSeed: "r1", answers: [], votesCastByVoter: {}, pairsPerVoter: 8 });
    expect(result.events).toEqual([]);
    expect(result.winnerPlayerIds).toEqual([]);
  });

  it("N=1: walkover only, ignores any votes passed in", () => {
    const result = scoreRound({
      roundSeed: "r1",
      answers: [{ id: "a", authorId: "p-a", wins: 0, comparisons: 0, submittedAt: 100 }],
      votesCastByVoter: { "p-b": 3 },
      pairsPerVoter: 8,
    });
    expect(result.events).toEqual([{ playerId: "p-a", kind: "walkover", points: WALKOVER_POINTS }]);
    expect(result.winnerPlayerIds).toEqual(["p-a"]);
  });

  it("N=2: no qualifying points, but finalist/finale/win still awarded", () => {
    const answers = [
      { id: "a", authorId: "p-a", wins: 0, comparisons: 0, submittedAt: 100 },
      { id: "b", authorId: "p-b", wins: 0, comparisons: 0, submittedAt: 200 },
    ];
    const result = scoreRound({
      roundSeed: "r1",
      answers,
      finaleVotes: { a: 6, b: 4 },
      votesCastByVoter: {},
      pairsPerVoter: 8,
    });
    expect(result.events.some((e) => e.kind === "qualifying")).toBe(false);
    expect(result.events).toEqual(
      expect.arrayContaining([
        { playerId: "p-a", kind: "finalist", points: FINALIST_BONUS },
        { playerId: "p-b", kind: "finalist", points: FINALIST_BONUS },
        { playerId: "p-a", kind: "finale", points: 180 },
        { playerId: "p-b", kind: "finale", points: 120 },
        { playerId: "p-a", kind: "win", points: WIN_BONUS },
      ]),
    );
  });

  it("awards a sweep bonus for a unanimous finale with >= 3 votes", () => {
    const answers = [
      { id: "a", authorId: "p-a", wins: 0, comparisons: 0, submittedAt: 100 },
      { id: "b", authorId: "p-b", wins: 0, comparisons: 0, submittedAt: 200 },
    ];
    const result = scoreRound({
      roundSeed: "r1",
      answers,
      finaleVotes: { a: 3, b: 0 },
      votesCastByVoter: {},
      pairsPerVoter: 8,
    });
    expect(result.events).toEqual(
      expect.arrayContaining([{ playerId: "p-a", kind: "sweep", points: SWEEP_BONUS }]),
    );
  });

  it("does not award a sweep bonus below 3 total finale votes even if unanimous", () => {
    const answers = [
      { id: "a", authorId: "p-a", wins: 0, comparisons: 0, submittedAt: 100 },
      { id: "b", authorId: "p-b", wins: 0, comparisons: 0, submittedAt: 200 },
    ];
    const result = scoreRound({
      roundSeed: "r1",
      answers,
      finaleVotes: { a: 2, b: 0 },
      votesCastByVoter: {},
      pairsPerVoter: 8,
    });
    expect(result.events.some((e) => e.kind === "sweep")).toBe(false);
  });

  it("runs a full N>=3 round end to end with vote points", () => {
    const answers = [
      { id: "a", authorId: "p-a", wins: 4, comparisons: 4, submittedAt: 100 },
      { id: "b", authorId: "p-b", wins: 1, comparisons: 1, submittedAt: 100 },
      { id: "c", authorId: "p-c", wins: 0, comparisons: 4, submittedAt: 100 },
    ];
    const result = scoreRound({
      roundSeed: "r1",
      answers,
      finalistIds: ["a", "b"],
      finaleVotes: { a: 5, b: 2 },
      votesCastByVoter: { "p-c": 8 },
      pairsPerVoter: 8,
    });
    expect(result.events).toEqual(
      expect.arrayContaining([
        { playerId: "p-a", kind: "qualifying", points: 83 },
        { playerId: "p-b", kind: "qualifying", points: 67 },
        { playerId: "p-c", kind: "qualifying", points: 17 },
        { playerId: "p-a", kind: "finalist", points: FINALIST_BONUS },
        { playerId: "p-b", kind: "finalist", points: FINALIST_BONUS },
        { playerId: "p-c", kind: "votes", points: 16 },
        { playerId: "p-a", kind: "win", points: WIN_BONUS },
      ]),
    );
  });
});
