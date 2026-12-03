// Load test (SPEC §16): N bot players join one game, answer, vote with random
// delays, finale-vote, through a handful of rounds. Checks: no errors, phases
// advance on time, p95 server round-trip latency < 300ms.
//
// Usage:
//   node scripts/load-test.ts --origin http://localhost:5173 --bots 150 --rounds 3
import { PartySocket } from "partysocket";
import WS from "ws";

type Args = { origin: string; bots: number; rounds: number };

function parseArgs(): Args {
  const args: Record<string, string> = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
  return {
    origin: args.origin ?? "http://localhost:5173",
    bots: Number(args.bots ?? 150),
    rounds: Number(args.rounds ?? 3),
  };
}

type Metrics = {
  errors: { code: string; from: string }[];
  ackLatenciesMs: number[];
  phaseDeadlineMisses: string[];
};

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function createGame(origin: string): Promise<{ code: string; hostToken: string }> {
  const res = await fetch(`${origin}/api/games`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ libraryIds: ["it-classics"], settings: { numRounds: 50 } }),
  });
  if (!res.ok) throw new Error(`POST /api/games failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { code: string; hostToken: string };
}

function socketOptions(origin: string, room: string, query: Record<string, string>) {
  const url = new URL(origin);
  return {
    host: url.host,
    protocol: (url.protocol === "https:" ? "wss" : "ws") as "wss" | "ws",
    party: "game",
    room,
    query,
    WebSocket: WS as unknown as typeof WebSocket,
    maxEnqueuedMessages: 50,
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runBot(origin: string, code: string, index: number, metrics: Metrics): PartySocket {
  const playerId = `bot-${index}`;
  const socket = new PartySocket(socketOptions(origin, code, { role: "player", _pk: playerId }));
  let answered = false;
  let joined = false;
  const pendingAcks = new Map<string, number>();

  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({ type: "join", nickname: `Bot${index}` }));
  });

  socket.addEventListener("message", (ev: MessageEvent) => {
    const msg = JSON.parse(ev.data as string) as Record<string, unknown>;

    if (msg.type === "ack" && typeof msg.msgId === "string") {
      const sentAt = pendingAcks.get(msg.msgId);
      if (sentAt !== undefined) {
        metrics.ackLatenciesMs.push(Date.now() - sentAt);
        pendingAcks.delete(msg.msgId);
      }
    } else if (msg.type === "error") {
      metrics.errors.push({ code: String(msg.code), from: playerId });
    } else if (msg.type === "state") {
      joined = true;
      const phase = msg.phase as string;
      const round = msg.round as { id: string } | undefined;
      const me = msg.me as { answered?: boolean; passed?: boolean } | undefined;

      if (phase !== "ANSWER") answered = false;

      if (phase === "ANSWER" && round && !answered && !me?.answered) {
        answered = true;
        const delay = 500 + Math.random() * 15000;
        setTimeout(() => {
          const msgId = crypto.randomUUID();
          pendingAcks.set(msgId, Date.now());
          socket.send(JSON.stringify({ type: "answer", roundId: round.id, text: `Bot ${index}'s answer`, msgId }));
        }, delay);
      }
    } else if (msg.type === "pair.offer") {
      const pairId = msg.pairId as string;
      const delay = 200 + Math.random() * 3000;
      setTimeout(() => {
        const choice = Math.random() < 0.45 ? "l" : Math.random() < 0.9 ? "r" : "skip";
        socket.send(JSON.stringify({ type: "pair.vote", pairId, choice }));
      }, delay);
    }
  });

  socket.addEventListener("close", (ev) => {
    if (joined && ev.code !== 1000) metrics.errors.push({ code: `close_${ev.code}`, from: playerId });
  });

  return socket;
}

async function driveHost(origin: string, code: string, hostToken: string, rounds: number, botCount: number, metrics: Metrics) {
  const host = new PartySocket(socketOptions(origin, code, { role: "host", token: hostToken }));
  await new Promise<void>((resolve) => host.addEventListener("open", () => resolve(), { once: true }));

  let latestState: Record<string, unknown> | null = null;
  host.addEventListener("message", (ev: MessageEvent) => {
    const msg = JSON.parse(ev.data as string) as Record<string, unknown>;
    if (msg.type === "state") latestState = msg;
    if (msg.type === "error") {
      console.error("host error:", msg.code, msg.message);
      metrics.errors.push({ code: String(msg.code), from: "host" });
    }
  });

  const waitForState = (pred: (s: Record<string, unknown>) => boolean, timeoutMs = 30000): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const start = Date.now();
      const tick = () => {
        if (latestState && pred(latestState)) return resolve(latestState);
        if (Date.now() - start > timeoutMs) {
          console.error("timeout; last state was:", JSON.stringify(latestState));
          return reject(new Error("timed out waiting for host state"));
        }
        setTimeout(tick, 100);
      };
      tick();
    });

  console.log(`Waiting for ${botCount} players to join…`);
  await waitForState((s) => (s.playerCount as number) >= botCount * 0.95, 60000);
  console.log(`Players joined: ${(latestState as Record<string, unknown>).playerCount}`);

  for (let r = 1; r <= rounds; r++) {
    console.log(`\n--- Round ${r}/${rounds} ---`);
    host.send(JSON.stringify({ type: "host.startRound" }));
    const answerStart = Date.now();
    await waitForState((s) => s.phase === "ANSWER", 90000).catch(() => {
      metrics.phaseDeadlineMisses.push(`round ${r}: never entered ANSWER`);
    });

    await waitForState((s) => s.phase !== "ANSWER", 45000).catch(() => {
      metrics.phaseDeadlineMisses.push(`round ${r}: ANSWER never ended`);
      host.send(JSON.stringify({ type: "host.advance" }));
    });
    console.log(`ANSWER phase took ${Date.now() - answerStart}ms`);

    await waitForState((s) => s.phase !== "VOTE", 45000).catch(() => {
      metrics.phaseDeadlineMisses.push(`round ${r}: VOTE never ended`);
      host.send(JSON.stringify({ type: "host.advance" }));
    });

    await waitForState((s) => s.phase !== "FINALE", 20000).catch(() => {
      metrics.phaseDeadlineMisses.push(`round ${r}: FINALE never ended`);
      host.send(JSON.stringify({ type: "host.advance" }));
    });

    await waitForState((s) => s.phase === "RESULTS");
    console.log(`Round ${r} reached RESULTS.`);
    await wait(500);
  }

  host.send(JSON.stringify({ type: "host.endGame" }));
  host.close();
}

async function main() {
  const { origin, bots, rounds } = parseArgs();
  console.log(`Load test: ${bots} bots, ${rounds} rounds, against ${origin}`);

  const { code, hostToken } = await createGame(origin);
  console.log(`Created game ${code}`);

  const metrics: Metrics = { errors: [], ackLatenciesMs: [], phaseDeadlineMisses: [] };
  const started = Date.now();

  const sockets: PartySocket[] = [];
  for (let i = 0; i < bots; i++) {
    sockets.push(runBot(origin, code, i, metrics));
    // Stagger connects slightly so we test sustained join traffic, not one instant burst.
    if (i % 20 === 0) await wait(50);
  }

  await driveHost(origin, code, hostToken, rounds, bots, metrics);
  await wait(1000);
  for (const s of sockets) s.close();

  const durationMs = Date.now() - started;
  const sortedLatencies = [...metrics.ackLatenciesMs].sort((a, b) => a - b);
  const p50 = percentile(sortedLatencies, 50);
  const p95 = percentile(sortedLatencies, 95);
  const p99 = percentile(sortedLatencies, 99);

  console.log("\n=== Load test results ===");
  console.log(`Duration: ${(durationMs / 1000).toFixed(1)}s`);
  console.log(`Ack round-trips sampled: ${sortedLatencies.length}`);
  console.log(`Latency p50/p95/p99: ${p50}ms / ${p95}ms / ${p99}ms`);
  console.log(`Errors: ${metrics.errors.length}`);
  if (metrics.errors.length > 0) {
    const byCode = new Map<string, number>();
    for (const e of metrics.errors) byCode.set(e.code, (byCode.get(e.code) ?? 0) + 1);
    for (const [code_, count] of byCode) console.log(`  ${code_}: ${count}`);
  }
  console.log(`Phase-deadline misses: ${metrics.phaseDeadlineMisses.length}`);
  for (const m of metrics.phaseDeadlineMisses) console.log(`  ${m}`);

  const pass = metrics.errors.length === 0 && metrics.phaseDeadlineMisses.length === 0 && p95 < 300;
  console.log(pass ? "\nPASS" : "\nFAIL");
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
