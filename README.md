# Group Wit

A Quiplash-style party game for **big remote groups**. Everyone writes an answer to a prompt, everyone votes on pairs of anonymous answers on their own device, and the two best answers go head to head on the shared screen.

Built for quick rounds between sprint-review demos on Teams or Zoom calls: about 70 seconds of timed phases per round (under 2 minutes with results), with a running leaderboard.

- 50–200 players per game, several games at once, join with a 4-letter code or a QR code
- Works on phones and laptop browsers; nothing to install
- Prompt libraries are bundled JSON (`prompts/`), so PRs to add prompts are welcome
- Runs on Cloudflare Workers + Durable Objects ([PartyServer](https://github.com/cloudflare/partykit/tree/main/packages/partyserver)), normally within the free plan

> **Status:** in development. See [`docs/SPEC.md`](docs/SPEC.md).

## Prerequisites (Cloudflare account)

Before deploying (see M0 in `docs/SPEC.md`), you need:

1. A Cloudflare account (free sign-up at [dash.cloudflare.com](https://dash.cloudflare.com)).
2. **Workers & Durable Objects enabled** on that account. This project uses SQLite-backed Durable Objects (`new_sqlite_classes`) — check the dashboard (Workers & Pages → Durable Objects) for whether your plan supports this; it has changed over time, and you may be prompted to upgrade to the Workers Paid plan ($5/mo).
3. **A domain managed by Cloudflare** (zone added, nameservers pointed at Cloudflare), so the Worker can be bound to a custom domain instead of `*.workers.dev` — some corporate network filters block `*.workers.dev`, and PartyServer is WebSocket-only with no fallback (D14), so this isn't optional for real use.
   - The domain lives in a named Wrangler **environment** in `wrangler.jsonc` (`env.production.routes`), not at the config's root, so a plain `pnpm run deploy -- --env production`... see below never ships to the wrong domain by accident.
   - This project's own dev/test deploy uses **`groupwit.kretzmer.co.za`** (the `production` environment). Self-hosters: add your own `env.<name>.routes` block, or deploy without `--env` to land on `*.workers.dev`.
4. `wrangler` CLI installed and authenticated (`npx wrangler login`, or a scoped API token for CI/CD).

This list is kept up to date here as setup requirements change — check it again before each deploy.

## Self-hosting
_Coming in M5: "Deploy to Cloudflare" button and setup notes._

## Contributing prompts
1. Add entries to the end of an existing file in `prompts/`, or create a new library.
2. Keep IDs stable and unique (`itc-061`, `spl-041`, …) and keep prompts work-safe.
3. The CI validates every file against `prompts/library.schema.json`.

## Licence
[MIT](LICENSE)
