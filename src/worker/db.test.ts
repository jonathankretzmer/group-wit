import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import * as db from "./db";
import type { GameServer } from "./game-server";

describe("db.ts against a real GameServer Durable Object", () => {
  it("runs migrations and performs basic queries", async () => {
    const id = env.Game!.idFromName("test-db");
    const stub = env.Game!.get(id);

    await runInDurableObject(stub, async (instance: GameServer) => {
      const sql = instance.sql.bind(instance);
      db.runMigrations(sql);

      db.setMeta(sql, "code", "TEST");
      expect(db.getMetaJSON<string>(sql, "code")).toBe("TEST");
      expect(db.getMetaJSON<{ a: number }>(sql, "missing")).toBeUndefined();

      db.insertPlayer(sql, { id: "p1", nickname: "Alice", nickKey: "alice", joinedAt: 1 });
      expect(db.getPlayer(sql, "p1")?.nickname).toBe("Alice");
      expect(db.getPlayerByNickKey(sql, "alice")?.id).toBe("p1");

      db.insertRound(sql, { id: "r1", number: 1, promptId: "x-1", promptText: "...", startedAt: 1 });
      expect(db.getRound(sql, "r1")?.status).toBe("active");

      const answer = db.upsertAnswer(sql, {
        id: "a1",
        roundId: "r1",
        playerId: "p1",
        text: "hi",
        submittedAt: 2,
      });
      expect(answer.id).toBe("a1");

      const edited = db.upsertAnswer(sql, {
        id: "a1-new",
        roundId: "r1",
        playerId: "p1",
        text: "hi again",
        submittedAt: 3,
      });
      expect(edited.id).toBe("a1"); // id stays stable across edits
      expect(edited.text).toBe("hi again");

      db.incrementAnswerWins(sql, "a1");
      db.incrementAnswerComparisons(sql, "a1");
      expect(db.listAnswers(sql, "r1")[0]).toMatchObject({ wins: 1, comparisons: 1 });

      db.setPass(sql, "r1", "p2", 10);
      expect(db.hasPassed(sql, "r1", "p2")).toBe(true);
      expect(db.countPasses(sql, "r1")).toBe(1);
      db.clearPass(sql, "r1", "p2");
      expect(db.hasPassed(sql, "r1", "p2")).toBe(false);

      db.insertVoteGroup(sql, { id: "group1", roundId: "r1", voterId: "p3", answerIds: ["a1", "a2"], shownAt: 5 });
      expect(db.getOpenVoteGroup(sql, "r1", "p3")?.id).toBe("group1");
      db.voteGroup(sql, "group1", "a1", 6);
      expect(db.getOpenVoteGroup(sql, "r1", "p3")).toBeUndefined();
      expect(db.countNonSkipVotesByVoter(sql, "r1")).toEqual({ p3: 1 });

      db.upsertFinaleVote(sql, "r1", "p3", "a1", 7);
      expect(db.countFinaleVotes(sql, "r1")).toEqual({ a1: 1 });
      expect(db.hasFinaleVoted(sql, "r1", "p3")).toBe(true);

      db.insertScoreEvent(sql, "r1", "p1", "walkover", 100);
      db.addPlayerScore(sql, "p1", 100);
      expect(db.getPlayer(sql, "p1")?.score).toBe(100);
      // PK conflict is silently ignored, so re-applying is idempotent
      db.insertScoreEvent(sql, "r1", "p1", "walkover", 100);
      expect(db.listScoreEventsForRound(sql, "r1")).toHaveLength(1);

      db.markPromptUsed(sql, "x-1");
      expect(db.listUsedPromptIds(sql)).toEqual(["x-1"]);
    });
  });
});
