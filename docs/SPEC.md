# Wit Or Miss — Specification

**Status:** v0.1 draft, ready to implement
**Licence:** MIT
**Stack:** Cloudflare Workers + Durable Objects (PartyServer) · PartySocket · React + Vite

---

## 1. Summary

Wit Or Miss is a Quiplash-style writing-and-voting game for **large groups (50–200 players)**, built for a remote audience on a video call (Microsoft Teams). Each player can play from a phone or a laptop browser.

It is played in **single rounds**, typically between sprint-review demos:

1. A prompt appears. **Everyone** writes an answer — or passes if they'd rather not.
2. Every player votes for their favourite in a few random **groups** of anonymous answers on their own device (2-way by default, configurable).
3. Optionally, the best answers go **head to head** on the shared screen, and everyone votes.
4. Authors are revealed, points are awarded, and a **running leaderboard** carries across rounds.

A round's timed phases take **about 70 seconds** with default timings (30 s / 30 s / 10 s); a full round including the RESULTS pause is typically under 2 minutes.

### 1.1 Goals
- Every attendee can submit an answer, not just 8 players.
- Several games can run at the same time; players join with a short code.
- Anyone can run it again: one host creates a game, and the scores persist across rounds in that game.
- Open source and self-hostable in a single Cloudflare deploy.

### 1.2 Non-goals for v1
- Teams or team scoring.
- Moderation (approval queue or word filter). §14 leaves room for it.
- Custom prompts written by the host in the UI. Prompts come from bundled libraries.
- Accounts or SSO. Identity is a nickname plus a browser-held player ID.
- Choosing the next team to present. That's handled outside the game.

---

## 2. Decisions log

| # | Decision | Rationale |
|---|---|---|
| D1 | One Durable Object per game, addressed by room code | Isolation, no cross-game coordination, unlimited objects |
| D2 | Server-authoritative game logic in the DO | Timers, scoring, and preventing self-votes and double votes must not be trusted to clients |
| D3 | PartyServer `Server` with `hibernate: true` | Idle games cost nothing; state is rebuilt from SQLite in `onStart()` |
| D4 | SQLite storage (`ctx.storage.sql`) is the source of truth | Survives eviction; in-memory fields are a cache only |
| D5 | Pairwise voting on devices; only the finale on the shared screen | 75 answers can't be read off a screen share; screen-share lag doesn't affect device voting |
| D6 | Ranking by Laplace-smoothed win rate `(w+1)/(c+2)` | Simple, explainable, order-independent (unlike Elo) |
| D7 | Scores are per person and cumulative within a game | Per requirements; no teams |
| D8 | Prompt libraries bundled as JSON in the repo and imported at build time | Versioned, reviewable through PRs, no admin UI needed |
| D9 | Host selects the library; each round draws a random unused prompt, with re-roll | Host keeps control without having to write prompts |
| D10 | Idempotency through natural keys, not message-ID tables | Answer per (round, player), vote per pair, finale vote per (round, voter); PartySocket replays buffered messages on reconnect |
| D11 | Host authenticated by a random host token (hash stored) | No accounts needed; the token stays in the host's browser |
| D12 | Display view needs no token | It only shows public information |
| D13 | Single package: Vite + `@cloudflare/vite-plugin` (Worker + SPA + static assets) | One dev server, one deploy, one domain |
| D14 | No non-WebSocket fallback | PartyServer is WebSocket-only. Risk accepted, but checked first (M0) |
| D15 | Phase names unified as `LOBBY / ANSWER / VOTE / FINALE / RESULTS / ENDED` everywhere (code, protocol, UI) | Avoids a gerund-vs-noun mismatch between internal state names and player-facing copy |
| D16 | Tie-breaks (qualifying ranking and finale) are speed-based: the earlier `submitted_at` wins, ahead of comparison-count/co-winner fallbacks | Rewards decisive answers and gives a fair, explainable tiebreak for large groups where exact score ties are common |
| D17 | Default phase timings shortened to ANSWER 30 s / VOTE 30 s / FINALE 10 s | Keeps rounds snappy between demos; players decide faster than the original defaults assumed |
| D18 | Players may explicitly **pass** on a round (`answer.pass`) instead of only timing out | Faster early-advance in large groups; reversible by submitting an answer before the deadline |
| D19 | An answer is locked the instant it's accepted — no edits, no switching to pass. A replayed PartySocket resend of the identical text is a harmless no-op (D10); a distinct second submit is rejected (`already_answered`) | Prevents last-second answer-sniping once a player has committed; still safe under message replay |
| D20 | A game can draw prompts from more than one library at once, picked at random from the union of their pools | Prompt IDs are already library-prefixed and unique (§10), so pooling libraries needs no new collision handling |
| D21 | Host configures a target round count (`settings.numRounds`, default 15); `host.startRound` is refused past that count (`no_rounds_left`) rather than the game auto-ending | Keeps the existing host-driven model (RESULTS → ENDED is always an explicit `host.endGame`) while still giving a hard stop on rounds |
| D22 | Display's join code and QR code live together in a fixed corner and stay visible in every phase, not just LOBBY | Lets latecomers join mid-game by scanning, without the host having to return to LOBBY |
| D23 | Rate limiting is an in-memory per-connection token bucket (20 burst, refilling at 5/s), not persisted | It's a soft abuse guard, not game state (D4); losing a bucket on hibernation just means a fresh allowance, which is an acceptable, self-correcting failure mode |
| D24 | Progress broadcasts (§7.2) are coalesced with a single in-memory 250 ms debounce timer per DO, not a persisted schedule | Same reasoning as D23: at most one broadcast is lost per hibernation, and the next answer/vote re-triggers it |
| D25 | `settings.useTimer` (default true) lets the host turn off the ANSWER/VOTE/FINALE countdown entirely; untimed phases never schedule a "phase" alarm and fall back to the same expiry-alarm path LOBBY/RESULTS already use | Some groups want to read every answer aloud before moving on; `host.advance` already existed as the manual escape hatch, so this just stops the automatic one from firing |
| D26 | Qualifying voting is generalised from fixed pairs to groups of `settings.votingGroupSize` answers (default **2**, so an untouched game behaves exactly as before); a voter picks one favourite per group instead of judging a sequence of pairs | A voter needs far fewer decisions to give the same per-answer comparison coverage once the group size is above 2 — the whole point of the change, for large games where VOTE was the slow phase |
| D27 | The Finale is generalised from a fixed two-way vote to a vote among the top `votingGroupSize` qualifying answers, gated by `settings.finaleDramaRound` (default **true**); turning it off skips FINALE entirely and the round goes straight from VOTE to RESULTS | Reuses the existing "no finale votes → decide on qualifying score" rule (§5.3) as the *only* winner-decision path, rather than adding a second one; RESULTS still carries the qualifying ranking so the Display can stage its own reveal client-side with no extra server round-trip |
| D28 | `settings.extraVoting` (default **true**) caps a voter at exactly one group when turned off, instead of the usual multi-group cap `settings.groupsPerVoter` (renamed from `pairsPerVoter`) | The single biggest lever for shortening VOTE at large player counts: one decision per voter instead of several |
| D29 | Group assignment (§5.2) still scans combinations in exposure order, generalising the original nested pair loop to `groupSize` nested levels, rather than approximating with something cheaper | `groupsPerVoter` is capped at 20 and `votingGroupSize` at 8 (§11), so the only case where many combinations must be skipped as already-seen is when C(eligible, groupSize) is itself small — which bounds the whole search cheaply no matter how large the player count gets. This keeps the exact even-coverage guarantee a full drain always had at `groupSize: 2`, which an approximate scheme (e.g. a sliding window) does not |
| D30 | The Display (shared screen) shows the leaderboard continuously, in a fixed sidebar, in every phase — not just LOBBY/RESULTS/ENDED as before | The group should be able to glance at standings at any time, not only in the gaps between rounds; the data was already recomputed on every score change (§7.2), only the client was hiding it |
| D31 | A player's own leaderboard view widens from top 3 + own row to top 10 + own row, matching the Display's cutoff; when shown, their own row beneath also states how many players are ahead of them | Top 3 told most players nothing about their own standing in a 50-200 player game; top 10 is more often where they actually are, and the explicit count reads better than inferring it from a bare rank number |
| D32 | A player's nickname, and a host's last-used libraries and settings, persist in `localStorage` independently of any one game code, with an explicit "reset to defaults" control in both the join form and the host setup form | Convenience for repeat play (a recurring sprint-review slot) without retyping a nickname or reselecting settings each time; the live game's own settings in its DO remain the only authoritative copy once a game exists — this is a prefill, not a second source of truth |
| D33 | The game is rebranded "Wit Or Miss" (from "Group Wit"), deployed at `witormiss.kretzmer.co.za` (from `groupwit.kretzmer.co.za`); the repo, package name and Worker script name stay `group-wit` for now | Repo/package rename is deferred to a separate change (it touches CI, the self-host "Deploy to Cloudflare" button's repo URL, and risks orphaning the existing Worker if done carelessly); the brand name and the domain the public sees were the only parts asked for here |



---

## 3. Roles and surfaces

| Role | Route | Auth | Purpose |
|---|---|---|---|
| **Host** | `/host/:code` | host token | Controls: one or more libraries, target round count, prompt preview and re-roll, start round, advance or extend, kick, end game. Includes a "display mode" toggle that hides the controls. |
| **Display** | `/display/:code` | none | Shared-screen view: join code and QR code, timers, progress, finale, results, leaderboard. Meant to be opened in a second window and screen-shared. |
| **Player** | `/play/:code` | player ID (localStorage) | Join with nickname, answer, vote on pairs, finale vote, see own score and rank. Mobile-first, works on desktop. |
| **Home** | `/` | none | "Join a game" (code + nickname) and "Host a game" (choose libraries, round count and settings). |

---

## 4. Game flow

### 4.1 State machine

```mermaid
stateDiagram-v2
    [*] --> LOBBY: game created
    LOBBY --> ANSWER: host.startRound
    ANSWER --> VOTE: deadline | all connected players resolved (answered or passed) | host.advance
    ANSWER --> RESULTS: < 2 answers at close (void or walkover)
    VOTE --> FINALE: deadline | all voters exhausted pairs | host.advance
    ANSWER --> FINALE: exactly 2 answers (skip VOTE)
    FINALE --> RESULTS: deadline | all eligible voters voted | host.advance
    RESULTS --> LOBBY: host.toLobby
    RESULTS --> ANSWER: host.startRound (next round)
    LOBBY --> ENDED: host.endGame
    RESULTS --> ENDED: host.endGame
    ENDED --> [*]: storage purged after expiry
```

Any active phase (ANSWER, VOTE, FINALE) can be cancelled with `host.cancelRound`. The round is marked void, no points are awarded, and the game returns to LOBBY.

### 4.2 Phases

| Phase | Default duration | Player sees | Display shows |
|---|---|---|---|
| LOBBY | — | "Waiting for next round", own score and rank | Join URL, player count (code + QR code are always in the corner, and the leaderboard sidebar is always visible, in every phase — D30) |
| ANSWER | 30 s | Prompt, text box (max 80 chars), submit or edit until the deadline, small "Pass" option | Prompt, countdown, "N answered, P passed of M" |
| VOTE | 30 s | One group of up to `votingGroupSize` answers at a time, pick a favourite (or "can't decide"); next group as soon as a vote is cast; "done" after the cap | "Voting…", countdown, total votes cast |
| FINALE | 10 s | The top `votingGroupSize` qualifying answers, pick one (finalists can't vote). Phase is skipped entirely when `settings.finaleDramaRound` is off | Prompt, finalists (anonymous), countdown, "N voted". Not shown when `finaleDramaRound` is off |
| RESULTS | until host acts | Own result: points this round, own answer's win rate, new rank | Winner reveal, vote split (if a finale ran), every finalist's author, top 5 qualifying answers with authors, leaderboard top 10 |
| ENDED | — | Final rank | Final leaderboard (podium for top 3) |

### 4.3 Early advance

- **ANSWER → next:** when every *connected* player who was connected when the round started (or who joined during it) has either submitted an answer or passed, and at least 2 answers exist (passes don't count toward that minimum). An answer locks immediately on submit (§5.1), but a pass is still reversible by submitting an answer before the deadline, so early advance waits a **3 s grace period** after the last first resolution.
- **VOTE → FINALE:** when every connected eligible voter has reached their pair cap or run out of pairs.
- **FINALE → RESULTS:** when every connected eligible voter has voted.
- Host can always `host.advance` (skip the rest of the phase) or `host.extend` (+15 s, up to 3 times per phase).

### 4.4 Joining mid-round
- Joining during LOBBY or ANSWER: can answer (or pass).
- Joining during VOTE: can't answer, but can vote on pairs.
- Joining during FINALE: can vote in the finale.
- Late joiners start with 0 points.

---

## 5. Round rules

### 5.1 Answers
- One answer per player per round, **locked the instant it's accepted** — the player can't edit or resubmit it, and can't switch to a pass afterwards. A second, distinct `answer` (or a `answer.pass`) once one is stored is rejected with `already_answered`. A replayed PartySocket resend of the *identical* text (D10) is a harmless no-op, not an edit.
- Trimmed; 1–80 characters after trimming; whitespace runs collapsed; no HTML (always rendered as text).
- Exact duplicate answers (case-insensitive after trimming) are allowed and scored separately.
- A player may **pass** instead of answering (`answer.pass`) at any point before they've submitted an answer. A pass earns no qualifying points but counts as that player's round resolution for early-advance (§4.3). Passing is reversible by submitting an answer before the deadline (which then locks); once an answer exists, passing is no longer available.

### 5.2 Group voting (qualifying)

Let `A` be the set of answers in the round, `N = |A|`.

| N | Behaviour |
|---|---|
| 0 | Round void. RESULTS shows "No answers". |
| 1 | Walkover: the author wins the round (see scoring). Skip VOTE and FINALE. |
| 2 | Skip VOTE; both answers go straight to FINALE. |
| ≥ 3 | VOTE as below. |

**Group assignment** is done on the server, on demand, one group at a time per voter (D26):

```
eligible(v)   = answers not authored by voter v
seen(v)       = set of group keys (sorted answer ids) already shown to v
groupSize(v)  = min(settings.votingGroupSize, |eligible(v)|)
maxGroups(v)  = C(|eligible(v)|, groupSize(v))
cap(v)        = settings.extraVoting ? min(settings.groupsPerVoter, maxGroups(v)) : min(1, maxGroups(v))

nextGroup(v):
  if count(seen(v)) >= cap(v): return DONE
  sort eligible(v) by exposure ascending, ties broken randomly
  for combo in every groupSize(v)-combination of sorted eligible(v), in that sorted order:
    if combo's id-set not in seen(v):
      exposure[x]++ for every x in combo        # counted on assignment, not vote
      return shuffle(combo)                     # display order
  return DONE
```

- `exposure` is kept in memory and rebuilt from the `vote_groups` table in `onStart()`.
- A voter has at most **one open group** at a time. Reconnecting re-sends the open group, not a new one.
- A voter can **skip** a group ("can't decide"). It counts as seen, with no win or comparison recorded.
- On a vote: `comparisons++` for every answer in the group, `wins++` for the chosen one.
- At the default `votingGroupSize: 2`, this is exactly the pairwise voting of earlier versions, and `extraVoting: true` with `groupsPerVoter` reproduces the old `pairsPerVoter` cap — an untouched game behaves exactly as before (D26, D28), including the exact even-coverage guarantee a full drain always had.
- The combination scan generalises the original nested pair loop rather than approximating it (D29) — it stays cheap given the bounds on `groupsPerVoter` and `votingGroupSize` in §11.

**Ranking:** `score(a) = (wins + 1) / (comparisons + 2)`.
Tie-breaks, in order: earlier `answers.submitted_at` (the quicker answer wins), then more comparisons, then a deterministic shuffle seeded by `roundId`.
The top `min(settings.votingGroupSize, N)` answers become the finalists — 2 by default.

### 5.3 Finale

Gated by `settings.finaleDramaRound` (default **true**, D27).

**When on:**
- The finalists are shown anonymously, in random order (the same order for everyone).
- Every connected player except the finalists' authors can vote once for their favourite (upsert on `(roundId, voterId)` before the deadline, so a vote can be changed).
- Winner = most finale votes. **Tie:** higher qualifying score; if still tied, earlier `answers.submitted_at`; if still tied on every criterion (an exact dead heat), **co-winners** — among however many finalists are tied, not just two.
- If nobody votes in the finale, the winner is decided on qualifying score (the same tie-break chain, skipping the vote-count step).

**When off:**
- FINALE is skipped entirely: VOTE goes straight to RESULTS.
- The winner is decided on qualifying score — the same fallback used above when a finale runs but nobody votes, so there is exactly one winner-decision code path regardless of the setting.
- RESULTS still reports the qualifying ranking (top answers, §4.2), so the Display can stage its own "and the winner is…" reveal client-side without a second vote.

---

## 6. Scoring (per person, cumulative within a game)

All constants live in `src/shared/scoring.ts` and can be overridden per game in `settings`.

| Event | Points | Constant |
|---|---|---|
| Qualifying (every answer with ≥ 1 comparison) | `round(100 × score(a))` | `QUAL_MAX = 100` |
| Reaching the finale | +100 | `FINALIST_BONUS` |
| Finale votes | `round(300 × voteShare)` | `FINALE_POOL = 300` |
| Clean sweep (100 % of finale votes, ≥ 3 votes) | +100 | `SWEEP_BONUS` |
| Round winner (incl. co-winner) | +50 | `WIN_BONUS` |
| Walkover win (N = 1) | +100 total, no other awards | `WALKOVER_POINTS` |
| Each group vote cast (not skips) | +2, capped at `groupsPerVoter` votes | `VOTE_POINTS` |

- For N = 2 (no qualifying phase), qualifying points aren't awarded.
- An answer with 0 comparisons gets 0 qualifying points.
- `FINALIST_BONUS` goes to every one of the top `votingGroupSize` qualifying answers, whether or not an actual finale vote happens (§5.3) — it rewards qualifying highly, not winning a vote.
- Finale-vote points and the clean-sweep bonus need real finale votes; both are 0 when `finaleDramaRound` is off or nobody voted, and the round winner falls back to qualifying score (§5.3).
- `roundsWon` is tracked per player and shown on the leaderboard as a tie-breaker (points, then rounds won, then earliest join).
- The score breakdown per player per round is stored so RESULTS can show "+137 (qualifying 62, finalist 100…)".

---

## 7. Architecture

```
Browser (Host / Display / Player SPA, React)
   │  HTTPS: /api/*            WSS: /parties/game/:code?role=…
   ▼
Cloudflare Worker (src/worker/index.ts)
   ├─ static assets (Vite build)
   ├─ /api/libraries           → list bundled prompt libraries (metadata only)
   ├─ /api/games  POST         → create game: generate code + host token, init DO
   ├─ /api/games/:code GET     → exists? phase? (forwarded to DO onRequest)
   └─ routePartykitRequest()   → GameServer Durable Object (one per code)
                                   ├─ SQLite: meta, players, rounds, answers, vote_groups, finale_votes, used_prompts
                                   ├─ alarms: phase deadlines + game expiry
                                   └─ connections tagged host | display | player
```

### 7.1 Worker
- `routePartykitRequest(request, env, { onBeforeConnect })`. `onBeforeConnect` rejects codes that don't match `^[BCDFGHJKLMNPQRSTVWXZ]{4}$` with a 404 before waking any object.
- **Game creation** (`POST /api/games`, body `{ libraryIds, settings? }` — `libraryIds` is one or more library IDs; their prompt pools are combined):
  1. Generate a code from the 20 consonants above (4 chars = 160,000 codes; no vowels means no accidental words).
  2. Generate `hostToken` (32 random bytes, base64url).
  3. Call the DO's `init({ code, hostTokenHash, libraryIds, settings })` via RPC through the stub named by the code. `init()` first checks `ctx.storage.sql` for an existing `meta.code` row; if one is already there, it returns `ALREADY_EXISTS` without touching that game's state. On `ALREADY_EXISTS`, the worker retries with a newly generated code (max 5 attempts) and only returns a code to the client once `init()` actually succeeds.
  4. Return `{ code, hostToken }`. The client stores `hostToken` in `localStorage` under `gw:host:<code>`.
- Rate-limit `POST /api/games` per IP (Workers Rate Limiting binding, e.g. 10/min). Check the current wrangler syntax when implementing.

### 7.2 GameServer (Durable Object)
- `export class GameServer extends Server { static options = { hibernate: true } }`
- `onStart()`: run migrations (`CREATE TABLE IF NOT EXISTS …`), load meta, current round, players and exposure into memory.
- `onConnect(conn, ctx)`:
  - Not initialised → close `4004 game_not_found`.
  - Phase ENDED and role ≠ display/host → send final state, keep it open read-only.
  - `role=host` → check `sha256(token) === meta.hostTokenHash` (constant-time compare), else close `4001 unauthorised`.
  - `role=player` → `conn.id` is the player ID (PartySocket `id`). If another connection with the same ID is open, close the older one with `4009 replaced`.
  - Send `welcome` + role-filtered `state`.
- `getConnectionTags()` → `[role]`, so it can `getConnections("host")` etc.
- `conn.setState({ role, playerId })` (well under the 2 KB limit).
- `onMessage`: parse JSON → validate with zod (`src/shared/protocol.ts`) → dispatch. Invalid → `error { code: "bad_message" }`.
- **Alarms:** only one alarm per DO. Store `meta.alarmPurpose` ∈ `phase | expiry`.
  - Entering a timed phase: `setAlarm(phaseEndsAt)`.
  - Entering LOBBY, RESULTS or ENDED: `setAlarm(lastActivityAt + settings.expiryHours)`.
  - `onAlarm()`: if purpose is `phase` and `now >= phaseEndsAt` → advance. If purpose is `expiry` and `now >= lastActivityAt + expiry` → close all connections `4010 expired`, then `ctx.storage.deleteAll()`.
- **Broadcast throttling:** progress counts (answers and votes) are coalesced and sent to host and display at most every 250 ms. Phase changes are sent straight away to everyone. **M1 note:** the first implementation sends progress immediately on every event, uncoalesced; the 250 ms coalescing is deferred to M4 (hardening at 150+ players), since it's a load concern, not a correctness one.

### 7.3 Clock sync
Every `state` message includes `serverNow` (epoch ms) and `phaseEndsAt`. Clients keep `offset = serverNow − Date.now()` (smoothed) and count down to `phaseEndsAt − offset`. The server never sends ticks.

### 7.4 PartySocket client settings
- `id`: player ID from `localStorage["gw:pid:<code>"]` (nanoid, created on first join).
- `query`: `{ role, token? }`.
- `maxEnqueuedMessages: 20` (default is unlimited). Server-side idempotency (D10) makes replays safe.
- On close codes 4001/4003/4004/4010 → don't reconnect; show the relevant screen.

### 7.5 Location
The DO is created near the first request (the host creating the game). `getServerByName(..., { locationHint })` can be set from the `LOCATION_HINT` env var (e.g. `afr`). Check in M0 which data centre the object actually lands in, and measure latency from Durban.

**M0 result (2026-12-02):** deployed to `groupwit.kretzmer.co.za` (since renamed to `witormiss.kretzmer.co.za`, D33); the edge request was served from Cloudflare's **JNB** (Johannesburg) colo (`cf-ray` suffix). A WSS round trip (connect + echo) from the build environment measured **~100ms**. Still needed: a real test from a corporate laptop/VPN and a phone on mobile data, both from Durban, per the milestone's actual done-criteria.

---

## 8. Data model (SQLite, per game DO)

```sql
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL            -- JSON-encoded
);
-- keys: code, hostTokenHash, libraryIds, settings, createdAt, lastActivityAt,
--       phase, currentRoundId, phaseEndsAt, extensionsUsed, alarmPurpose, schemaVersion

CREATE TABLE IF NOT EXISTS players (
  id         TEXT PRIMARY KEY,   -- PartySocket id
  nickname   TEXT NOT NULL,
  nick_key   TEXT NOT NULL UNIQUE, -- lower(trim(nickname)) for uniqueness
  joined_at  INTEGER NOT NULL,
  score      INTEGER NOT NULL DEFAULT 0,
  rounds_won INTEGER NOT NULL DEFAULT 0,
  kicked     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rounds (
  id           TEXT PRIMARY KEY,
  number       INTEGER NOT NULL,
  prompt_id    TEXT NOT NULL,
  prompt_text  TEXT NOT NULL,
  status       TEXT NOT NULL,    -- active | complete | void
  started_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  finalists    TEXT,             -- JSON array of answer ids, in display order
  winner_ids   TEXT              -- JSON array of player ids
);

CREATE TABLE IF NOT EXISTS answers (
  id           TEXT PRIMARY KEY,
  round_id     TEXT NOT NULL,
  player_id    TEXT NOT NULL,
  text         TEXT NOT NULL,
  submitted_at INTEGER NOT NULL,
  wins         INTEGER NOT NULL DEFAULT 0,
  comparisons  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (round_id, player_id)
);

CREATE TABLE IF NOT EXISTS answer_passes (
  round_id   TEXT NOT NULL,
  player_id  TEXT NOT NULL,
  passed_at  INTEGER NOT NULL,
  PRIMARY KEY (round_id, player_id)
);

CREATE TABLE IF NOT EXISTS vote_groups (
  id        TEXT PRIMARY KEY,
  round_id  TEXT NOT NULL,
  voter_id  TEXT NOT NULL,
  answers   TEXT NOT NULL,       -- JSON array of answer ids, in display order
  choice    TEXT,                -- an answer id | 'skip' | NULL (open)
  shown_at  INTEGER NOT NULL,
  voted_at  INTEGER
);
CREATE INDEX IF NOT EXISTS vote_groups_voter ON vote_groups (round_id, voter_id);

CREATE TABLE IF NOT EXISTS finale_votes (
  round_id  TEXT NOT NULL,
  voter_id  TEXT NOT NULL,
  choice    TEXT NOT NULL,       -- a finalist answer id
  voted_at  INTEGER NOT NULL,
  PRIMARY KEY (round_id, voter_id)
);

CREATE TABLE IF NOT EXISTS score_events (
  round_id  TEXT NOT NULL,
  player_id TEXT NOT NULL,
  kind      TEXT NOT NULL,       -- qualifying | finalist | finale | sweep | win | walkover | votes
  points    INTEGER NOT NULL,
  PRIMARY KEY (round_id, player_id, kind)
);

CREATE TABLE IF NOT EXISTS used_prompts (
  prompt_id TEXT PRIMARY KEY
);
```

- `players.score` is a denormalised sum of `score_events`. Write both in one `transactionSync`.
- Scores are applied once, when leaving FINALE (or at walkover). The `score_events` primary key makes it idempotent if `onAlarm` runs twice.
- Expected volume per round with 75 players at the default `votingGroupSize: 2`: ~75 answers, ~600 vote groups, ~75 finale votes. Trivial. A larger `votingGroupSize` or `extraVoting: false` only shrinks this.

---

## 9. Protocol (`src/shared/protocol.ts`)

All messages are JSON with a `type` field. Inbound messages are validated with zod. `msgId` is optional and only echoed back in `ack` or `error` so the client can match them up.

### 9.1 Client → server

```ts
// any role
type Ping        = { type: "ping" };

// player
type Join        = { type: "join"; nickname: string; msgId?: string };
type SubmitAnswer= { type: "answer"; roundId: string; text: string; msgId?: string };
type Pass        = { type: "answer.pass"; roundId: string; msgId?: string };
type GroupVote   = { type: "group.vote"; groupId: string; choice: string /* answer id */ | "skip"; msgId?: string };
type FinaleVote  = { type: "finale.vote"; roundId: string; choice: string /* a finalist answer id */; msgId?: string };

// host
type SetLibraries = { type: "host.setLibraries"; libraryIds: string[] };  // LOBBY/RESULTS only
type Reroll      = { type: "host.reroll" };                               // new prompt preview
type StartRound  = { type: "host.startRound"; promptId?: string };       // defaults to current preview
type Advance     = { type: "host.advance" };
type Extend      = { type: "host.extend" };                               // +15 s
type CancelRound = { type: "host.cancelRound" };
type ToLobby     = { type: "host.toLobby" };
type Kick        = { type: "host.kick"; playerId: string };
type UpdateSettings = { type: "host.settings"; settings: Partial<Settings> }; // LOBBY/RESULTS only
type EndGame     = { type: "host.endGame" };
```

### 9.2 Server → client

```ts
type Welcome = { type: "welcome"; role: Role; you?: { playerId: string; nickname?: string } };

type State = {
  type: "state";
  serverNow: number;
  phase: Phase;
  phaseEndsAt?: number;
  round?: {
    id: string; number: number; prompt: string;
    answerCount?: number;           // host/display
    finalists?: AnswerPublic[];     // FINALE+ and RESULTS (always ≤ votingGroupSize)
    results?: RoundResults;         // RESULTS
  };
  playerCount: number;              // connected players
  totalRounds: number;              // settings.numRounds, every role
  leaderboard?: LeaderRow[];        // top 10 for display/host; players get top 10 + own row if outside it (D31)
  // role-specific
  host?: { libraryIds: string[]; libraryNames: string[]; promptPreview?: { id: string; text: string }; settings: Settings; remainingPrompts: number };
  me?: {
    nickname?: string; score: number; rank?: number;
    answered?: boolean; myAnswer?: string; passed?: boolean;   // ANSWER
    canAnswer?: boolean; canVote?: boolean;
    finaleVote?: string;                     // a finalist answer id
    lastRound?: PlayerRoundSummary;          // RESULTS
  };
};

type GroupOffer = { type: "group.offer"; groupId: string; candidates: AnswerPublic[]; index: number; cap: number };
type GroupDone  = { type: "group.done" };
type Progress  = { type: "progress"; answered?: number; passed?: number; votesCast?: number; finaleVotes?: number; eligible?: number };
type Ack       = { type: "ack"; msgId: string };
type ErrorMsg  = { type: "error"; code: ErrorCode; message: string; msgId?: string };

type AnswerPublic = { id: string; text: string };   // never includes author before RESULTS
```

**Error codes:** `bad_message`, `wrong_phase`, `not_joined`, `nickname_taken`, `nickname_invalid`, `answer_invalid`, `already_answered` (editing or passing after an answer is locked, §5.1), `not_eligible` (e.g. finalist voting in the finale), `unknown_group` (stale/unknown group, or a finale vote for an answer that isn't a current finalist), `already_voted`, `forbidden`, `unknown_library`, `no_prompts_left`, `no_rounds_left` (D21), `game_full`.

**Close codes:** `4001` unauthorised host · `4003` kicked · `4004` game not found · `4009` replaced by newer connection · `4010` game expired.

### 9.3 Privacy rule
Authors are **never** sent to anyone (including the host) before RESULTS. The display and host get counts, not texts, during ANSWER.

---

## 10. Prompt libraries

- Location: `prompts/*.json`, validated against `prompts/library.schema.json` in CI.
- Imported into the Worker at build time (`import.meta.glob` or explicit imports) and exposed as metadata on `/api/libraries`.
- Format:

```json
{
  "id": "it-classics",
  "name": "IT Classics",
  "description": "General developer and IT humour",
  "version": 1,
  "locale": "en",
  "prompts": [
    { "id": "itc-001", "text": "A commit message that should get you walked out of the building", "tags": ["dev"] }
  ]
}
```

- Prompt IDs are stable and unique within the library (`<prefix>-NNN`). Never reuse a retired ID.
- `text` is 10–140 characters, phrased so an answer completes it. No trailing blank (`___`) is needed.
- A host selects **one or more** libraries (`libraryIds`); the draw pool is the union of their `prompts`. Prompt IDs are library-prefixed, so pooling several libraries can't collide.
- Selection: random from `pool − used_prompts`. `host.reroll` draws another one (the re-rolled prompt is not marked used). Starting a round marks the prompt as used. When the pool is empty → `no_prompts_left` and the host is offered "Reset used prompts".
- Changing the selected libraries in LOBBY doesn't clear `used_prompts` (IDs are library-prefixed).

Shipped libraries: `it-classics` (60 prompts), `sprint-life` (40 prompts), `hogwarts-helpdesk` (50 prompts — Harry Potter × IT support).

---

## 11. Settings and defaults

```ts
type Settings = {
  useTimer: boolean;         // true — when false, ANSWER/VOTE/FINALE never auto-advance; the host must click Advance
  answerSecs: number;        // 30   (20–180)
  voteSecs: number;          // 30   (15–120)
  finaleSecs: number;        // 10   (10–60)
  votingGroupSize: number;   // 2    (2–8)   — "Number of Voting Options": answers per VOTE group, and finalist count
  groupsPerVoter: number;    // 8    (1–20)  — cap when extraVoting is true (renamed from pairsPerVoter, D28)
  extraVoting: boolean;      // true — false caps every voter at exactly one VOTE group, ignoring groupsPerVoter (D28)
  finaleDramaRound: boolean; // true — false skips FINALE; RESULTS replays the qualifying ranking instead (D27)
  maxAnswerChars: number;    // 80   (20–140)
  maxPlayers: number;        // 200  (hard cap 500)
  expiryHours: number;       // 24
  numRounds: number;         // 15   (1–50)
};
```

---

## 12. Client apps

- React + Vite + TypeScript; React Router for the four routes in §3.
- One `useGame(code, role)` hook wraps `usePartySocket`, keeps the latest `state`, open `group.offer`, clock offset, connection status.
- Brand mark: a dart-in-target SVG (`public/icon.svg`, transparent background), doubling as the favicon (`index.html`'s `<link rel="icon">`) and shown next to the "Wit Or Miss" wordmark on Home and in Display's corner cluster (D33).
- **Display:** desktop-only, not optimised for mobile — a single scrollable page, laid out as a left 2/3 "current round" working area (prompt, progress, finale voting, round results) and a right 1/3 floating "game stats" sidebar (player/round counts, and the leaderboard, D30), sticky so it stays visible while the main area scrolls. Join code and a small QR code (`qrcode` npm) to `https://<host>/play/<CODE>` are always visible together in the corner, in every phase, not just LOBBY — a latecomer can join mid-game without waiting for the host to return to the lobby. Respects `prefers-reduced-motion`.
- **Player:** mobile-first. Once submitted, an answer is shown locked ("✓ Submitted") with no way to edit or resubmit it (§5.1). A small "Pass" link lets a player opt out of answering instead (reversible by typing an answer before the deadline, which then locks it). Group voting is one big tap target per candidate (2 at the default `votingGroupSize`) plus a small "Skip". The nickname field prefills from a locally stored last-used nickname (D32). In LOBBY/RESULTS, also shows the top-10 leaderboard with the player's own row beneath it (and how many players are ahead) when they're outside the top 10 (D31). Shows "Reconnecting…" when the socket isn't open.
- **Host:** console with a multi-select library picker, target round count, prompt preview + re-roll, start, advance, extend, cancel, settings (including `votingGroupSize`, `extraVoting`, `finaleDramaRound`), player list with kick, end game. "Open display window" button. The library/settings picker prefills from, and a "reset to defaults" clears, a locally stored last-used configuration (D32) — carried into the "Host a game" form on Home too. Keep the host token out of URLs.
- Accessibility: all actions keyboard-operable; WCAG AA contrast; timers announced with `aria-live="polite"` at 10 s and 0 s only.

---

## 13. Security and abuse

- Validate every inbound message with zod. Reject payloads > 2 KB.
- Nickname: 1–20 chars after trimming, unique per game (case-insensitive), no control characters.
- Render all user text as text (no `dangerouslySetInnerHTML`).
- Host token: 32 random bytes; only the SHA-256 hash is stored; compared in constant time; sent as a query parameter on the WS upgrade only (not logged by the app).
- Kicked players: `players.kicked = 1`, connection closed `4003`, rejected on reconnect with the same ID. (Rejoining with a new browser ID is possible and accepted for v1.)
- Per-connection message rate limit in the DO: 20 msgs/s burst, 5/s sustained. Excess → `error` and drop.
- `maxPlayers` enforced on `join` → `game_full`.
- Game creation rate-limited per IP (§7.1). Games self-delete after `expiryHours` of inactivity.

---

## 14. Future (not v1, but don't block it)

- **Moderation:** add an `answers.status` column (`visible | hidden`) and a `host.hideAnswer` message. Pairing and finalist selection already go through one `eligibleAnswers()` function, so hiding can be added there.
- **Custom prompts per game:** add a `custom_prompts` table and a host UI; selection already goes through one `promptPool()` function.
- **Teams:** add a `players.team` column and team aggregates on the leaderboard.
- **Export results:** `GET /api/games/:code/export` (host token) → JSON/CSV.

---

## 15. Operations

- `wrangler.jsonc`: one Worker, `durable_objects.bindings: [{ name: "Game", class_name: "GameServer" }]` (the binding is named `Game`, not `GameServer`, so PartyServer's `/parties/<binding>/<name>` routing matches the `/parties/game/:code` path used in §7), `migrations: [{ tag: "v1", new_sqlite_classes: ["GameServer"] }]`, assets directory from the Vite build.
- Deploy to a **custom domain** (some corporate filters block `*.workers.dev`). Dev/test domain: `witormiss.kretzmer.co.za`.
- "Deploy to Cloudflare" button in the README for self-hosters.
- **Cost:** the Workers Free plan is expected to be enough. A rough estimate is about 1,000 billable requests for a 10-round, 75-player session, against 100k/day. On the free plan, going over a limit errors out instead of billing.
- Logging: `console.log` structured JSON for phase transitions and errors only. No answer text in logs.

---

## 16. Testing

| Layer | Tooling | What |
|---|---|---|
| Unit | Vitest | `pairing.ts` (exposure balance, never self-pair, cap, no repeats, at `votingGroupSize` 2 and above), `scoring.ts` (all edge cases in §5–6), `ranking`, code generator, validators |
| DO integration | `@cloudflare/vitest-plugin` | Full round with simulated sockets; hibernation round-trip (evict → `onStart` rebuild → continue); alarm double-fire idempotency; reconnect replay of buffered votes |
| Load | `scripts/load-test.ts` (Node + `partysocket` + `ws`) | 150 bots join one game, answer, vote with random delays, finale vote. Check: no errors, phase advances on time, p95 server round-trip < 300 ms from SA |
| Manual | Two-person dry run on Teams | Screen-share legibility, audio off, QR scan from screen, corporate laptop on VPN |

**Pairing property test:** for N ∈ {3, 5, 20, 75} and V = N voters each doing the full cap, the max−min exposure difference across answers is ≤ 2.

---

## 17. Milestones

| # | Milestone | Done when |
|---|---|---|
| **M0** | **Connectivity spike** | Minimal PartyServer echo deployed to a custom domain. WebSocket connects from an SA Home Loans laptop on the corporate network/VPN and from a phone on mobile data. DO location and latency recorded. **If WebSockets are blocked on the corporate network, stop and revisit D14.** |
| M1 | Server core | DO with schema, join, the full state machine with alarms, pairing, scoring; unit and integration tests green |
| M2 | Player + display UI | Playable end to end locally with 3 browsers |
| M3 | Host console | Library selection, re-roll, advance, extend, cancel, kick, end game |
| M4 | Hardening | Load test at 150 bots passes; rate limits; expiry; reconnect UX |
| M5 | OSS release | README, deploy button, screenshots, CI (lint, typecheck, test, prompt schema validation) |

**M1 result (2026-12-02):** `GameServer` implements the full state machine (§4), SQLite schema and queries (`src/worker/db.ts`, §8), pairing (`src/shared/pairing.ts`) and scoring (`src/shared/scoring.ts`) wired end to end, `init()` with the already-exists check, `onStart()` rebuild (meta, pairing exposure, cached RESULTS data), and the host controls from §9.1. Prompt libraries load via `src/shared/libraries.ts`.

Green: 34 unit tests (pairing/scoring/gamecode) + 4 DO-integration tests (`@cloudflare/vitest-plugin`, real WebSockets via `SELF`/`exports.default.fetch`) — a full round end to end with exact scores asserted, plus `host.cancelRound`. Typecheck and `vite build` clean.

**M2 result (2026-12-02):** React + Vite client wired up per §12 — `App.tsx` routes `/`, `/host/:code`, `/display/:code`, `/play/:code`; one `useGame(code, role)` hook (`src/client/useGame.ts`) wraps `usePartySocket`, tracking `state`, `pairOffer`, `progress`, clock offset (`serverNow`), connection status and terminal close codes. `idStore.ts` persists the player's browser ID and the host token in `localStorage`, keyed per game code. The Worker (`src/worker/index.ts`) grew the `/api/libraries` and `/api/games` HTTP endpoints that M1 deferred, serving `env.ASSETS` for everything else — needed for the Home screen's "host a game" flow.

- **Player** (`routes/Player.tsx`): join form, then per-phase panels for ANSWER (submit/pass, 80-char counter), VOTE (two tap targets + skip), FINALE, RESULTS (points breakdown, win rate, new rank) and ENDED; shows a terminal message for closes the socket won't retry (4001/4003/4004/4010).
- **Display** (`routes/Display.tsx`): join code, QR code (`components/QrCode.tsx`, `qrcode` npm), per-phase progress counts, leaderboard, final results.
- **Host** (`routes/Host.tsx`): enough of a console to drive a game end to end for this milestone — re-roll, start, advance, extend, cancel round, end game, prompt preview, progress counts. The fuller console (player list, kick, settings, library re-pick) is M3 scope.
- `components/Countdown.tsx` renders the phase deadline against `serverNow`.

Typecheck, `vitest run` (34 tests), `vitest run -c vitest.workers.config.ts` (4 DO-integration tests) and `vite build` (both the Worker and client bundles) are all clean. Not yet done: an actual 3-browser manual run — Claude's browser-automation tool could not reach `localhost:5173` in this sandbox (plain `curl` got a 200; the extension's `navigate` call did not), so the done-criterion "playable end to end locally with 3 browsers" needs a human pass (`pnpm run dev`, then open `/`, `/host/:code`, `/play/:code` and `/display/:code` in separate tabs).

Deferred out of M1, tracked for later milestones:
- Hibernation round-trip and alarm-double-fire-idempotency integration tests (§16) — not yet written.
- A rare edge case: if a player joins in the last 3 s grace window of ANSWER, the early-advance deadline doesn't un-shorten.
- `host.resetUsedPrompts` (§10, "the host is offered 'Reset used prompts'") has no corresponding protocol message yet — a pre-existing gap between §10's prose and §9.1's message list, not newly introduced.

**M3 result (2026-12-02):** Closed the gap §12 already specified for the Host console but M2 deferred:

- `State.host` gained `players: { id, nickname, score, connected }[]` (host-only; never sent to Display or Player). `Host.tsx` renders it as a panel with a kick button per row, sending the already-implemented `host.kick`.
- `Host.tsx` gained a "Settings" panel (LOBBY/RESULTS only, same gate as re-roll/start) that re-sends `host.setLibraries` and `host.settings` — the server side of both was already in place from M1, only the console UI was missing.

3 new DO-integration tests: host.setLibraries/host.settings update the host's view; the players list is correct and `host.kick` disconnects with 4003; a flooding connection gets `rate_limited` (see M4). Typecheck, 41 unit tests, 10 DO-integration tests, and the build are all clean.

**M4 result (2026-12-02):** Hardening items from §13/§7.2, in order:

- **Rate limiting** (§13): a per-connection, in-memory token bucket in `GameServer` (20 burst, 5/s refill; D23) checked on every `onMessage` before parsing. Excess messages get a `rate_limited` error and are dropped, not closed. Covered by a DO-integration test (flood past 20 → `rate_limited`).
- **Progress coalescing** (§7.2, D24): `broadcastProgress()` now debounces to one send per 250 ms per DO instead of firing on every single answer/vote.
- **Reconnect UX**: Player, Host and Display all show a plain "Reconnecting…" line whenever `status !== "open"` and the connection isn't in a terminal close state — `partysocket` already auto-reconnects; this just surfaces that it's doing so.
- **Expiry**: already fully implemented in M1 (`scheduleExpiry`/`onAlarm` purpose `"expiry"` → `ctx.storage.deleteAll()`); verified it's still intact, no changes needed.
- **Load test** (`scripts/load-test.ts`, Node + `partysocket` + `ws`, no new runtime deps beyond `ws`): drives one DO through N rounds with up to 150 simulated players, measuring ack round-trip latency and phase-deadline misses. At 150 bots against **local dev** (`vite dev`'s in-process Workers runtime): the round completed correctly end to end with **0 errors and 0 phase-deadline misses**, but **p95 ack latency was ~2.4 s**, well over the §16 target of 300 ms. Joining 150 players serially is the bottleneck — each `join` still broadcasts full state to every connection (a pre-existing O(n²) cost from M1, not something this change introduced), and local dev's Durable Object SQLite shim is known to be markedly slower than the real edge. Correctness at 150 players is therefore verified; the latency criterion needs a re-run against the deployed `witormiss.kretzmer.co.za` origin (`pnpm run load-test -- --origin https://witormiss.kretzmer.co.za --bots 150 --rounds 3`) before M4's done-criteria can be called fully met, and the O(n²) join-broadcast is worth revisiting (e.g. coalescing join broadcasts the way D24 now coalesces progress) if production numbers are also poor. This session's sandbox has no network route to Cloudflare's API (`wrangler whoami` fails with `fetch failed`, the same restriction that blocked `npm`/`pnpm` registry access elsewhere in this session), so that deploy and re-run has to happen from an unrestricted machine — tracked as still open.

**M5 result (2026-12-02):** `.github/workflows/ci.yml` runs on every push/PR: typecheck, `scripts/validate-prompts.ts` (a small dependency-free JSON-Schema-subset interpreter for `prompts/library.schema.json`, plus a cross-file check that prompt IDs are globally unique per D20), both test suites, and the build. README gained a "Deploy to Cloudflare" button (`deploy.workers.cloudflare.com`) and a Development section listing the test/load-test/validate commands. Not done: **lint** — there is no linter installed in this repo (no network access in this session to add one), so CI currently covers typecheck/test/prompt-validation/build but not a lint step; and **screenshots** — this session's browser-automation tool could not reach `localhost` in its sandbox (the same gap noted in M2), so no screenshots were captured for the README. Both are open follow-ups for a human or a differently-sandboxed session.

---

## 18. Open questions

1. Should players be able to see the full list of answers with authors after RESULTS (a "gallery")? Default: no, only the top 5.
2. Should the display leaderboard show more than the top 10 (e.g. scrolling through everyone at the end of the game)? Default: top 10 plus "and N more".
3. Do we want a sound or attention cue on the display when a phase changes? (Teams sharing needs "Include sound".)
