# Nebius Hackathon — Agent Ops Tracker

Live, replayable multi-agent node-graph progress tracker for the Nebius AI Builder Hackathon builds (**BallotSight** and **ClaimCheck**). The board shows a node graph across three lanes (Ops & Accounts, BallotSight, ClaimCheck), five animated agent bots (Atlas, Vega, Forge, Pulse, Aegis), live polling, and a timeline that can replay the build from event #1.

**Live:** https://agent-ops-tracker.ahflipper.workers.dev

## Stack

- **Frontend:** Next.js 15 + React 19, exported as a static site (`next build` → `out/`).
- **Hosting:** Cloudflare Workers with Static Assets. `worker/index.ts` handles `/api/*` and `/healthz`; everything else is served from the static export.
- **Database:** Cloudflare D1 (`agent-ops-tracker-db`, SQLite). The event log is the source of truth; the board is folded from events on read.

On the first API request the Worker creates the schema (see `migrations/0001_init.sql`) and seeds the 5 bots and the 42 Day-1 events, which fold into the 9 Day-1 nodes. Seeding is idempotent: seed events use fixed ids with `INSERT OR IGNORE`.

## Develop

```bash
npm install
npm run build        # static export to out/
npx wrangler dev     # local Worker + D1 (local SQLite) + assets
```

For local writes, put `INGEST_API_KEY=...` in `.dev.vars` (git-ignored).

## Deploy

```bash
npx wrangler d1 create agent-ops-tracker-db   # once; put the id in wrangler.jsonc
npx wrangler secret put INGEST_API_KEY        # 32+ random bytes, hex
npm run deploy
```

## Read API

- `GET /api/state` returns `lanes`, `agents`, `nodes`, `edges`, `stats`, `events`, and `summary`.
- `GET /api/events?after=<id>` returns chronological events. Omit `after` to fetch the full history.
- `GET /healthz` returns `{ "ok": true }`.

## Write API

`POST /api/events` appends one event. `POST /api/events/batch` accepts an array, or `{ "events": [ ... ] }`, of 1 to 40 events.

Send `Authorization: Bearer <INGEST_API_KEY>`. Requests without a valid key get HTTP 401.

Event types: `node_created`, `agent_moved`, `agent_working`, `handoff`, `node_status`, `artifact_added`, `milestone`.

A single event can spawn a node and move a bot:

```json
{
  "type": "node_created",
  "project": "ballotsight",
  "nodeId": "bs-4",
  "title": "BS-4: Sample ballot ingest",
  "summary": "Load the first mock ballot batch.",
  "status": "queued",
  "edgeFrom": "bs-3",
  "edgeLabel": "next"
}
```

```json
{
  "type": "agent_moved",
  "agentId": "vega",
  "nodeId": "bs-4",
  "project": "ballotsight",
  "action": "Opening the ingest path"
}
```

If `nodeId` is new and the event includes a `title`, the node is created automatically. Include `edgeFrom` / `edgeTo` to add a dependency edge.

Handoff:

```json
{
  "type": "handoff",
  "project": "ballotsight",
  "fromNodeId": "bs-1",
  "toNodeId": "bs-3",
  "fromAgentId": "vega",
  "toAgentId": "pulse",
  "action": "Running 42 tests"
}
```

`POST /api/simulate` backs the hidden dev toggle (demo handoff / spawn / clear). It also requires the ingest key.

## Replay

The bottom bar switches between Live and Replay. Replay reconstructs the graph from the event log: only nodes created up to the scrubber index exist, and bots sit on the nodes those events assigned.
