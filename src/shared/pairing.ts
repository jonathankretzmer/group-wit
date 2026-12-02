export type PairAnswer = { id: string; authorId: string };

export interface PairingState {
  exposure: Map<string, number>;
}

export function createPairingState(answers: PairAnswer[]): PairingState {
  return { exposure: new Map(answers.map((a) => [a.id, 0])) };
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function pairCap(eligibleCount: number, pairsPerVoter: number): number {
  const maxPairs = (eligibleCount * (eligibleCount - 1)) / 2;
  return Math.min(pairsPerVoter, maxPairs);
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Picks the next pair to show `voterId`, per SPEC §5.2: least-exposed answers
 * first (ties broken randomly), skipping pairs already in `seen`. Mutates
 * `state.exposure` on assignment (not on vote), matching the spec's pseudocode.
 */
export function nextPair(
  answers: PairAnswer[],
  voterId: string,
  seen: ReadonlySet<string>,
  state: PairingState,
  pairsPerVoter: number,
  rng: () => number = Math.random,
): { left: string; right: string } | null {
  const eligible = answers.filter((a) => a.authorId !== voterId);
  const cap = pairCap(eligible.length, pairsPerVoter);
  if (seen.size >= cap) return null;

  const sorted = shuffle(eligible, rng).sort(
    (a, b) => state.exposure.get(a.id)! - state.exposure.get(b.id)!,
  );

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const key = pairKey(sorted[i].id, sorted[j].id);
      if (seen.has(key)) continue;
      state.exposure.set(sorted[i].id, state.exposure.get(sorted[i].id)! + 1);
      state.exposure.set(sorted[j].id, state.exposure.get(sorted[j].id)! + 1);
      return rng() < 0.5
        ? { left: sorted[j].id, right: sorted[i].id }
        : { left: sorted[i].id, right: sorted[j].id };
    }
  }
  return null;
}
