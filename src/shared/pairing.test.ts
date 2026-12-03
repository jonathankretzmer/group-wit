import { describe, expect, it } from "vitest";
import {
  createVotingState,
  groupCap,
  groupKey,
  maxGroups,
  nextGroup,
  type VoteCandidate,
  type VotingSettings,
} from "./pairing";

function makeAnswers(n: number): VoteCandidate[] {
  return Array.from({ length: n }, (_, i) => ({ id: `a${i}`, authorId: `p${i}` }));
}

function drainVoter(
  answers: VoteCandidate[],
  voterId: string,
  settings: VotingSettings,
  state = createVotingState(answers),
) {
  const seen = new Set<string>();
  const groups: string[][] = [];
  let group = nextGroup(answers, voterId, seen, state, settings);
  while (group) {
    groups.push(group);
    seen.add(groupKey(group));
    group = nextGroup(answers, voterId, seen, state, settings);
  }
  return groups;
}

const PAIR_SETTINGS: VotingSettings = { groupSize: 2, groupsPerVoter: 8, extraVoting: true };

describe("maxGroups / groupCap", () => {
  it("is C(eligible, groupSize) — at groupSize 2, exactly the old C(n,2)", () => {
    expect(maxGroups(10, 2)).toBe(45);
    expect(maxGroups(3, 2)).toBe(3);
    expect(maxGroups(2, 2)).toBe(1);
  });

  it("shrinks the group to the eligible count when groupSize exceeds it", () => {
    expect(maxGroups(3, 5)).toBe(1); // C(3,3)
  });

  it("caps at groupsPerVoter when enough combinations exist", () => {
    expect(groupCap(10, 8, 2, true)).toBe(8);
  });

  it("caps at the combination count when fewer exist", () => {
    expect(groupCap(3, 8, 2, true)).toBe(3);
    expect(groupCap(2, 8, 2, true)).toBe(1);
  });

  it("caps at 1 when extraVoting is off, regardless of groupsPerVoter", () => {
    expect(groupCap(10, 8, 2, false)).toBe(1);
    expect(groupCap(10, 8, 5, false)).toBe(1);
  });
});

describe("nextGroup", () => {
  it("never includes the voter's own answer", () => {
    const answers = makeAnswers(10);
    for (const group of drainVoter(answers, "p0", PAIR_SETTINGS)) {
      expect(group).not.toContain("a0");
    }
  });

  it("never repeats a group for the same voter", () => {
    const answers = makeAnswers(10);
    const keys = drainVoter(answers, "p0", PAIR_SETTINGS).map(groupKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("stops after reaching the cap", () => {
    const answers = makeAnswers(10);
    expect(drainVoter(answers, "p0", PAIR_SETTINGS)).toHaveLength(8);
  });

  it("exhausts all combinations when the cap exceeds them", () => {
    const answers = makeAnswers(3); // 2 eligible answers -> exactly 1 possible pair
    expect(drainVoter(answers, "p0", PAIR_SETTINGS)).toHaveLength(1);
  });

  it("returns null immediately once drained", () => {
    const answers = makeAnswers(3);
    const state = createVotingState(answers);
    const seen = new Set<string>();
    const first = nextGroup(answers, "p0", seen, state, PAIR_SETTINGS)!;
    seen.add(groupKey(first));
    expect(nextGroup(answers, "p0", seen, state, PAIR_SETTINGS)).toBeNull();
  });

  it("caps at exactly one group when extraVoting is off", () => {
    const answers = makeAnswers(10);
    const settings: VotingSettings = { groupSize: 2, groupsPerVoter: 8, extraVoting: false };
    expect(drainVoter(answers, "p0", settings)).toHaveLength(1);
  });

  it("shows every eligible answer in a single group once groupSize reaches the eligible count", () => {
    const answers = makeAnswers(5);
    const settings: VotingSettings = { groupSize: 5, groupsPerVoter: 8, extraVoting: true };
    const groups = drainVoter(answers, "p0", settings);
    expect(groups).toHaveLength(1);
    expect(groups[0].sort()).toEqual(["a1", "a2", "a3", "a4"]);
  });

  it("shrinks the group to the eligible count rather than erroring", () => {
    const answers = makeAnswers(3); // 2 eligible for p0
    const settings: VotingSettings = { groupSize: 5, groupsPerVoter: 8, extraVoting: true };
    const groups = drainVoter(answers, "p0", settings);
    expect(groups).toHaveLength(1);
    expect(groups[0].sort()).toEqual(["a1", "a2"]);
  });

  it("fully drains every combination evenly when the cap allows it (full C(n,2) drain)", () => {
    // 5 answers -> 4 eligible per voter -> C(4,2) = 6 groups each, well under groupsPerVoter.
    const answers = makeAnswers(5);
    const settings: VotingSettings = { groupSize: 2, groupsPerVoter: 8, extraVoting: true };
    const state = createVotingState(answers);
    for (let v = 0; v < 5; v++) drainVoter(answers, `p${v}`, settings, state);
    const exposures = [...state.exposure.values()];
    expect(new Set(exposures).size).toBe(1); // every answer touched exactly the same number of times
  });
});

describe("exposure balance property (SPEC §16)", () => {
  it.each([2, 3, 5, 8])(
    "keeps the exposure spread small for groupSize %i at the default cap (partial-drain, so a looser bound than a full drain)",
    (groupSize) => {
      const settings: VotingSettings = { groupSize, groupsPerVoter: 8, extraVoting: true };
      for (const n of [5, 20, 75]) {
        const answers = makeAnswers(n);
        const state = createVotingState(answers);
        for (let v = 0; v < n; v++) {
          drainVoter(answers, `p${v}`, settings, state);
        }
        const exposures = [...state.exposure.values()];
        expect(Math.max(...exposures) - Math.min(...exposures)).toBeLessThanOrEqual(groupSize + 2);
      }
    },
  );
});
