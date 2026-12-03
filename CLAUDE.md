# CLAUDE.md — Wit Or Miss

Quiplash-style writing-and-voting game for large remote groups (50–200 players) on Teams calls. Open source (MIT).

**The spec is the source of truth: read `docs/SPEC.md` before changing behaviour.** If an implementation decision contradicts the spec, update the spec (and its Decisions log, §2) in the same change.

## Stack
- Cloudflare Workers + Durable Objects via `partyserver` (pin exact version; it is pre-1.0)
- `partysocket` client (`usePartySocket` from `partysocket/react`)
- React + Vite + TypeScript, built and served by `@cloudflare/vite-plugin` (Worker + SPA + static assets in one package)
- zod for message validation, shared between client and server
- Vitest + `@cloudflare/vitest-plugin` (the renamed successor to `@cloudflare/vitest-pool-workers`, which is deprecated)

## Planned layout
```
src/worker/index.ts         Worker entry: /api/*, routePartykitRequest
src/worker/game-server.ts   GameServer Durable Object (state machine, alarms, connections)
src/worker/db.ts            schema/migrations + typed queries (ctx.storage.sql)
src/shared/pairing.ts       pure: pair assignment (SPEC §5.2)
src/shared/scoring.ts       pure: ranking + points (SPEC §5–6), constants
src/shared/protocol.ts      zod schemas + TS types for all messages (SPEC §9)
src/shared/gamecode.ts      pure: game code generation + validation (SPEC §7.1)
src/shared/libraries.ts     bundled prompt library loader
src/client/                 React app: routes /, /host/:code, /display/:code, /play/:code
prompts/*.json              prompt libraries (validate against prompts/library.schema.json)
scripts/load-test.ts        bot swarm load test (SPEC §16)
docs/SPEC.md                specification
```

## Non-negotiables
- Server-authoritative: clients never decide scores, deadlines or eligibility.
- SQLite is the source of truth; hibernation is on. Any in-memory field must be rebuildable in `onStart()`.
- Idempotency through natural keys (SPEC D10). Assume PartySocket will replay buffered messages.
- Never send answer authors to anyone before the RESULTS phase.
- Keep `pairing.ts` and `scoring.ts` pure and fully unit-tested.
- No answer text in logs.

## Order of work
Follow SPEC §17. **Do M0 (the connectivity spike on a custom domain from a corporate laptop) before anything else**: it's the main project risk.

## Prompt libraries
- Prompt IDs are stable; never renumber or reuse a retired ID. Add new prompts at the end.
- Keep prompts work-safe; they're shown on company calls.
