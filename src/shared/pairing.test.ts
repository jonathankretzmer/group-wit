import { describe, expect, it } from "vitest";
import { createPairingState, nextPair, pairCap, pairKey, type PairAnswer } from "./pairing";

function makeAnswers(n: number): PairAnswer[] {
  return Array.from({ length: n }, (_, i) => ({ id: `a${i}`, authorId: `p${i}` }));
}

function drainVoter(answers: PairAnswer[], voterId: string, pairsPerVoter: number, state = createPairingState(answers)) {
  const seen = new Set<string>();
  const pairs: { left: string; right: string }[] = [];
  let pair = nextPair(answers, voterId, seen, state, pairsPerVoter);
  while (pair) {
    pairs.push(pair);
    seen.add(pairKey(pair.left, pair.right));
    pair = nextPair(answers, voterId, seen, state, pairsPerVoter);
  }
  return pairs;
}

describe("pairCap", () => {
  it("caps at pairsPerVoter when enough combinations exist", () => {
    expect(pairCap(10, 8)).toBe(8);
  });

  it("caps at C(eligible, 2) when fewer combinations exist", () => {
    expect(pairCap(3, 8)).toBe(3);
    expect(pairCap(2, 8)).toBe(1);
  });
});

describe("nextPair", () => {
  it("never pairs a voter with their own answer", () => {
    const answers = makeAnswers(10);
    for (const { left, right } of drainVoter(answers, "p0", 8)) {
      expect(left).not.toBe("a0");
      expect(right).not.toBe("a0");
    }
  });

  it("never repeats a pair for the same voter", () => {
    const answers = makeAnswers(10);
    const keys = drainVoter(answers, "p0", 8).map((p) => pairKey(p.left, p.right));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("stops after reaching the cap", () => {
    const answers = makeAnswers(10);
    expect(drainVoter(answers, "p0", 8)).toHaveLength(8);
  });

  it("exhausts all combinations when the cap exceeds them", () => {
    const answers = makeAnswers(3); // 2 eligible answers -> exactly 1 possible pair
    expect(drainVoter(answers, "p0", 8)).toHaveLength(1);
  });

  it("returns null immediately once drained", () => {
    const answers = makeAnswers(3);
    const state = createPairingState(answers);
    const seen = new Set<string>();
    const first = nextPair(answers, "p0", seen, state, 8)!;
    seen.add(pairKey(first.left, first.right));
    expect(nextPair(answers, "p0", seen, state, 8)).toBeNull();
  });
});

describe("exposure balance property (SPEC §16)", () => {
  it.each([3, 5, 20, 75])(
    "keeps max-min exposure difference <= 2 for N=%i voters at their full (default) cap",
    (n) => {
      const pairsPerVoter = 8;
      const answers = makeAnswers(n);
      const state = createPairingState(answers);
      for (let v = 0; v < n; v++) {
        drainVoter(answers, `p${v}`, pairsPerVoter, state);
      }
      const exposures = [...state.exposure.values()];
      expect(Math.max(...exposures) - Math.min(...exposures)).toBeLessThanOrEqual(2);
    },
  );
});
