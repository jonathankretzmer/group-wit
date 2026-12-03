export type VoteCandidate = { id: string; authorId: string };

export interface VotingState {
  exposure: Map<string, number>;
}

export function createVotingState(answers: VoteCandidate[]): VotingState {
  return { exposure: new Map(answers.map((a) => [a.id, 0])) };
}

export function groupKey(ids: string[]): string {
  return [...ids].sort().join("|");
}

function combinationsCount(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let i = 0; i < k; i++) result = (result * (n - i)) / (i + 1);
  return Math.round(result);
}

/** C(eligibleCount, min(groupSize, eligibleCount)) — how many distinct groups exist at all. */
export function maxGroups(eligibleCount: number, groupSize: number): number {
  if (eligibleCount === 0) return 0;
  return combinationsCount(eligibleCount, Math.min(groupSize, eligibleCount));
}

export function groupCap(
  eligibleCount: number,
  groupsPerVoter: number,
  groupSize: number,
  extraVoting: boolean,
): number {
  const cap = Math.min(groupsPerVoter, maxGroups(eligibleCount, groupSize));
  return extraVoting ? cap : Math.min(cap, 1);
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
 * Index-combinations of size `k` from `[0, n)`, in lexicographic order.
 * `groupsPerVoter` is capped at 20 and `votingGroupSize` at 8 (§11), so the
 * space actually enumerated per call is tiny: the pathological case where
 * many combinations must be skipped as already-`seen` only arises when
 * C(n, k) itself is small, which bounds the whole search cheaply regardless
 * of how large `n` (the player count) gets.
 */
function* combinations(n: number, k: number): Generator<number[]> {
  if (k > n || k < 0) return;
  const idx = Array.from({ length: k }, (_, i) => i);
  while (true) {
    yield idx.slice();
    let i = k - 1;
    while (i >= 0 && idx[i] === n - k + i) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[i] + (j - i);
  }
}

export type VotingSettings = {
  groupSize: number;
  groupsPerVoter: number;
  extraVoting: boolean;
};

/**
 * Picks the next group to show `voterId`, per SPEC §5.2: the least-exposed
 * eligible answers first (ties broken randomly), skipping groups already in
 * `seen`. Mutates `state.exposure` on assignment (not on vote), matching the
 * spec's pseudocode. Returns the group in display order, or null when the
 * voter is out of eligible answers or has reached their cap. At
 * `groupSize: 2` this reproduces the original pairwise algorithm exactly.
 */
export function nextGroup(
  answers: VoteCandidate[],
  voterId: string,
  seen: ReadonlySet<string>,
  state: VotingState,
  settings: VotingSettings,
  rng: () => number = Math.random,
): string[] | null {
  const eligible = answers.filter((a) => a.authorId !== voterId);
  if (eligible.length === 0) return null;

  const groupSize = Math.min(settings.groupSize, eligible.length);
  const cap = groupCap(eligible.length, settings.groupsPerVoter, settings.groupSize, settings.extraVoting);
  if (seen.size >= cap) return null;

  const sorted = shuffle(eligible, rng).sort(
    (a, b) => state.exposure.get(a.id)! - state.exposure.get(b.id)!,
  );

  for (const idx of combinations(sorted.length, groupSize)) {
    const candidate = idx.map((i) => sorted[i]);
    const key = groupKey(candidate.map((c) => c.id));
    if (seen.has(key)) continue;
    for (const c of candidate) state.exposure.set(c.id, state.exposure.get(c.id)! + 1);
    return shuffle(candidate.map((c) => c.id), rng);
  }
  return null;
}
