import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { generateGameCode } from "../shared/gamecode";

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Msg = Record<string, unknown>;

type Client = {
  ws: WebSocket;
  messages: Msg[];
  send: (msg: object) => void;
  waitFor: (pred: (m: Msg) => boolean, timeoutMs?: number) => Promise<Msg>;
  waitForClose: (timeoutMs?: number) => Promise<number>;
};

async function connect(code: string, query: string): Promise<Client> {
  const res = await exports.default.fetch(
    new Request(`https://example.com/parties/game/${code}?${query}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  const ws = (res as unknown as { webSocket: WebSocket | null }).webSocket;
  if (!ws) throw new Error(`expected a websocket upgrade, got status ${res.status}`);
  ws.accept();

  const messages: Msg[] = [];
  const waiters: { pred: (m: Msg) => boolean; resolve: (m: Msg) => void }[] = [];
  let closeCode: number | null = null;
  const closeWaiters: ((code: number) => void)[] = [];
  ws.addEventListener("message", (ev: MessageEvent) => {
    const data = JSON.parse(ev.data as string) as Msg;
    messages.push(data);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pred(data)) {
        waiters[i].resolve(data);
        waiters.splice(i, 1);
      }
    }
  });
  ws.addEventListener("close", (ev: CloseEvent) => {
    closeCode = ev.code;
    while (closeWaiters.length) closeWaiters.shift()!(ev.code);
  });

  return {
    ws,
    messages,
    send: (msg) => ws.send(JSON.stringify(msg)),
    waitFor(pred, timeoutMs = 4000) {
      const existing = messages.find(pred);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout waiting for message")), timeoutMs);
        waiters.push({
          pred,
          resolve: (m) => {
            clearTimeout(timer);
            resolve(m);
          },
        });
      });
    },
    waitForClose(timeoutMs = 4000) {
      if (closeCode !== null) return Promise.resolve(closeCode);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout waiting for close")), timeoutMs);
        closeWaiters.push((code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
    },
  };
}

async function initGame(
  code: string,
  hostToken: string,
  opts?: { libraryIds?: string[]; settings?: Record<string, unknown> },
) {
  const id = env.Game!.idFromName(code);
  const stub = env.Game!.get(id);
  const hostTokenHash = await sha256Hex(hostToken);
  const result = await stub.init({
    code,
    hostTokenHash,
    libraryIds: opts?.libraryIds ?? ["it-classics"],
    settings: opts?.settings,
  });
  expect(result).toBe("OK");
  return stub;
}

function newCode(): string {
  return generateGameCode();
}

function isState(m: Msg, phase: string): boolean {
  return m.type === "state" && m.phase === phase;
}

describe("GameServer: full round over simulated sockets", () => {
  it("rejects a second init() for the same code", async () => {
    const code = newCode();
    const stub = await initGame(code, "secret");
    const again = await stub.init({ code, hostTokenHash: "x", libraryIds: ["it-classics"] });
    expect(again).toBe("ALREADY_EXISTS");
  });

  it("plays a full round end to end and scores it correctly", async () => {
    const code = newCode();
    await initGame(code, "secret");

    const host = await connect(code, "role=host&token=secret");
    const p1 = await connect(code, "role=player&_pk=p1");
    const p2 = await connect(code, "role=player&_pk=p2");
    const p3 = await connect(code, "role=player&_pk=p3");

    p1.send({ type: "join", nickname: "Alice" });
    p2.send({ type: "join", nickname: "Bob" });
    p3.send({ type: "join", nickname: "Carol" });
    await host.waitFor((m) => m.type === "state" && (m as { playerCount?: number }).playerCount === 3);

    host.send({ type: "host.startRound" });
    const answerState = await p1.waitFor((m) => isState(m, "ANSWER"));
    const roundId = ((answerState.round as { id: string }).id);
    expect(roundId).toBeTruthy();

    p1.send({ type: "answer", roundId, text: "Answer1" });
    p2.send({ type: "answer", roundId, text: "Answer2" });
    p3.send({ type: "answer", roundId, text: "Answer3" });

    // All 3 answered -> early-advance shortens the deadline but still waits
    // for the 3s grace period, so force it immediately via host.advance.
    host.send({ type: "host.advance" });
    const voteState = await host.waitFor((m) => isState(m, "VOTE"));
    expect((voteState.round as { answerCount?: number }).answerCount).toBeUndefined();

    async function voteFor(client: Client, preferredText: string) {
      const offer = await client.waitFor((m) => m.type === "pair.offer");
      const left = offer.left as { id: string; text: string };
      const right = offer.right as { id: string; text: string };
      const choice = left.text === preferredText ? "l" : right.text === preferredText ? "r" : "skip";
      client.send({ type: "pair.vote", pairId: offer.pairId, choice });
    }

    // P1 (Answer1) vs P2/P3: votes Answer2 over Answer3.
    // P2 (Answer2) vs P1/P3: votes Answer1 over Answer3.
    // P3 (Answer3) vs P1/P2: votes Answer1 over Answer2.
    await voteFor(p1, "Answer2");
    await voteFor(p2, "Answer1");
    await voteFor(p3, "Answer1");

    const finaleState = await host.waitFor((m) => isState(m, "FINALE"));
    const finalists = finaleState.round as { finalists?: { a: { text: string }; b: { text: string } } };
    const finalistTexts = [finalists.finalists!.a.text, finalists.finalists!.b.text].sort();
    expect(finalistTexts).toEqual(["Answer1", "Answer2"]);

    // Only Carol (author of Answer3, not a finalist) can vote in the finale —
    // the two finalists' own `me.canVote` must be false, so their clients
    // never show them a vote they'd just get rejected for.
    const p1Finale = await p1.waitFor((m) => isState(m, "FINALE"));
    const p2Finale = await p2.waitFor((m) => isState(m, "FINALE"));
    const p3Finale = await p3.waitFor((m) => isState(m, "FINALE"));
    expect((p1Finale.me as { canVote?: boolean }).canVote).toBe(false);
    expect((p2Finale.me as { canVote?: boolean }).canVote).toBe(false);
    expect((p3Finale.me as { canVote?: boolean }).canVote).toBe(true);

    const aIsAnswer1 = finalists.finalists!.a.text === "Answer1";
    p3.send({ type: "finale.vote", roundId, choice: aIsAnswer1 ? "a" : "b" });

    const resultsState = await host.waitFor((m) => isState(m, "RESULTS"));
    const results = resultsState.round as {
      results: { winnerIds: string[]; finaleVoteSplit: { a: number; b: number } };
    };
    expect(results.results.winnerIds).toEqual(["p1"]);
    expect(results.results.finaleVoteSplit).toEqual(aIsAnswer1 ? { a: 1, b: 0 } : { a: 0, b: 1 });

    const leaderboard = resultsState.leaderboard as { playerId: string; score: number; roundsWon: number }[];
    expect(leaderboard.map((r) => r.playerId)).toEqual(["p1", "p2", "p3"]);
    expect(leaderboard[0]).toMatchObject({ score: 527, roundsWon: 1 });
    expect(leaderboard[1]).toMatchObject({ score: 152, roundsWon: 0 });
    expect(leaderboard[2]).toMatchObject({ score: 27, roundsWon: 0 });

    const p1Results = await p1.waitFor((m) => isState(m, "RESULTS"));
    const p1Me = p1Results.me as { lastRound: { points: number; breakdown: Record<string, number>; newRank: number } };
    expect(p1Me.lastRound.points).toBe(527);
    expect(p1Me.lastRound.newRank).toBe(1);
    expect(p1Me.lastRound.breakdown).toMatchObject({
      votes: 2,
      qualifying: 75,
      finalist: 100,
      finale: 300,
      win: 50,
    });
  });

  it("cancelRound voids the round with no scoring and returns to LOBBY", async () => {
    const code = newCode();
    await initGame(code, "secret");
    const host = await connect(code, "role=host&token=secret");
    const p1 = await connect(code, "role=player&_pk=p1");
    p1.send({ type: "join", nickname: "Alice" });
    await host.waitFor((m) => m.type === "state" && (m as { playerCount?: number }).playerCount === 1);

    host.send({ type: "host.startRound" });
    const answerState = await host.waitFor((m) => isState(m, "ANSWER"));
    const roundId = (answerState.round as { id: string }).id;
    p1.send({ type: "answer", roundId, text: "Doomed answer" });
    await p1.waitFor((m) => isState(m, "ANSWER") && (m.me as { answered?: boolean })?.answered === true);

    host.send({ type: "host.cancelRound" });
    const lobbyState = await host.waitFor((m) => isState(m, "LOBBY"));
    expect(lobbyState.round).toBeUndefined();

    const afterCancel = await p1.waitFor((m) => isState(m, "LOBBY") && m.me !== undefined);
    expect((afterCancel.me as { score: number }).score).toBe(0);
  });

  it("locks an answer after submit: a replay is a no-op, a real edit and a pass after are rejected", async () => {
    const code = newCode();
    await initGame(code, "secret");
    const host = await connect(code, "role=host&token=secret");
    const p1 = await connect(code, "role=player&_pk=p1");
    p1.send({ type: "join", nickname: "Alice" });
    await host.waitFor((m) => m.type === "state" && (m as { playerCount?: number }).playerCount === 1);

    host.send({ type: "host.startRound" });
    const answerState = await p1.waitFor((m) => isState(m, "ANSWER"));
    const roundId = (answerState.round as { id: string }).id;

    p1.send({ type: "answer", roundId, text: "First answer" });
    await p1.waitFor((m) => isState(m, "ANSWER") && (m.me as { answered?: boolean })?.answered === true);

    // A replayed submit of the identical text (e.g. PartySocket resending on reconnect) is harmless.
    p1.send({ type: "answer", roundId, text: "First answer", msgId: "replay" });
    const ack = await p1.waitFor((m) => m.type === "ack" && m.msgId === "replay");
    expect(ack).toBeTruthy();

    // A distinct second submit is a real edit attempt: rejected, answer stays locked.
    p1.send({ type: "answer", roundId, text: "Changed my mind", msgId: "edit" });
    const editErr = await p1.waitFor((m) => m.type === "error" && m.msgId === "edit");
    expect(editErr.code).toBe("already_answered");

    // Passing after an answer is submitted is also rejected.
    p1.send({ type: "answer.pass", roundId, msgId: "pass-after-answer" });
    const passErr = await p1.waitFor((m) => m.type === "error" && m.msgId === "pass-after-answer");
    expect(passErr.code).toBe("already_answered");

    const finalState = await p1.waitFor(
      (m) => isState(m, "ANSWER") && (m.me as { myAnswer?: string })?.myAnswer === "First answer",
    );
    expect((finalState.me as { passed?: boolean }).passed).toBe(false);
  });

  it("pools remainingPrompts across every selected library", async () => {
    const code = newCode();
    await initGame(code, "secret", { libraryIds: ["it-classics", "sprint-life"] });
    const host = await connect(code, "role=host&token=secret");

    const state = await host.waitFor((m) => isState(m, "LOBBY") && m.host !== undefined);
    const hostInfo = state.host as { libraryIds: string[]; remainingPrompts: number };
    expect(hostInfo.libraryIds).toEqual(["it-classics", "sprint-life"]);
    // Nothing used yet, so this is just the sum of both libraries' prompt counts (60 + 40):
    // proof the two libraries' pools were actually merged, not just the first one picked.
    expect(hostInfo.remainingPrompts).toBe(100);
  });

  it("refuses to start a round once settings.numRounds is reached", async () => {
    const code = newCode();
    await initGame(code, "secret", { settings: { numRounds: 1 } });
    const host = await connect(code, "role=host&token=secret");

    host.send({ type: "host.startRound" });
    const answerState = await host.waitFor((m) => isState(m, "ANSWER"));
    expect((answerState.round as { number: number }).number).toBe(1);

    host.send({ type: "host.cancelRound" });
    await host.waitFor((m) => isState(m, "LOBBY"));

    host.send({ type: "host.startRound" });
    const err = await host.waitFor((m) => m.type === "error");
    expect(err.code).toBe("no_rounds_left");
  });

  it("useTimer: false skips the auto-advance deadline but still early-advances once everyone answers", async () => {
    const code = newCode();
    await initGame(code, "secret", { settings: { useTimer: false } });
    const host = await connect(code, "role=host&token=secret");
    const p1 = await connect(code, "role=player&_pk=p1");
    const p2 = await connect(code, "role=player&_pk=p2");
    p1.send({ type: "join", nickname: "Alice" });
    p2.send({ type: "join", nickname: "Bob" });
    await host.waitFor((m) => m.type === "state" && (m as { playerCount?: number }).playerCount === 2);

    host.send({ type: "host.startRound" });
    const answerState = await p1.waitFor((m) => isState(m, "ANSWER"));
    expect(answerState.phaseEndsAt).toBeUndefined();
    const roundId = (answerState.round as { id: string }).id;

    p1.send({ type: "answer", roundId, text: "Answer1" });
    p2.send({ type: "answer", roundId, text: "Answer2" });

    // No host.advance here: with the timer off, the only alarm that can fire
    // is the early-advance grace window once both players have answered.
    // (Exactly 2 answers skips VOTE and goes straight to FINALE.)
    await host.waitFor((m) => isState(m, "FINALE"), 6000);
  }, 8000);

  it("host.setLibraries and host.settings update the host's view in LOBBY", async () => {
    const code = newCode();
    await initGame(code, "secret", { libraryIds: ["it-classics"] });
    const host = await connect(code, "role=host&token=secret");
    await host.waitFor((m) => isState(m, "LOBBY") && m.host !== undefined);

    host.send({ type: "host.setLibraries", libraryIds: ["it-classics", "sprint-life"] });
    const afterLibs = await host.waitFor(
      (m) => isState(m, "LOBBY") && (m.host as { libraryIds: string[] }).libraryIds.length === 2,
    );
    expect((afterLibs.host as { libraryNames: string[] }).libraryNames).toEqual(["IT Classics", "Sprint Life"]);

    host.send({ type: "host.settings", settings: { numRounds: 3 } });
    const afterSettings = await host.waitFor((m) => m.totalRounds === 3);
    expect(afterSettings.totalRounds).toBe(3);
  });

  it("lists connected players to the host, and host.kick disconnects one", async () => {
    const code = newCode();
    await initGame(code, "secret");
    const host = await connect(code, "role=host&token=secret");
    const p1 = await connect(code, "role=player&_pk=p1");
    p1.send({ type: "join", nickname: "Alice" });

    const withPlayer = await host.waitFor(
      (m) => m.type === "state" && (m.host as { players?: unknown[] } | undefined)?.players?.length === 1,
    );
    type HostPlayer = { id: string; nickname: string; score: number; connected: boolean };
    const players = (withPlayer.host as { players: HostPlayer[] }).players;
    expect(players[0]).toMatchObject({ nickname: "Alice", score: 0, connected: true });

    host.send({ type: "host.kick", playerId: players[0].id });
    expect(await p1.waitForClose()).toBe(4003);

    const afterKick = await host.waitFor(
      (m) => m.type === "state" && (m.host as { players: unknown[] }).players.length === 0,
    );
    expect((afterKick.host as { players: unknown[] }).players).toEqual([]);
  });

  it("rate limits a connection that floods past the burst allowance", async () => {
    const code = newCode();
    await initGame(code, "secret");
    const host = await connect(code, "role=host&token=secret");
    await host.waitFor((m) => isState(m, "LOBBY") && m.host !== undefined);

    for (let i = 0; i < 25; i++) host.send({ type: "ping" });
    const err = await host.waitFor((m) => m.type === "error" && m.code === "rate_limited");
    expect(err).toBeTruthy();
  });
});
