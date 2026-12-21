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

Event types: `node_created`, `agent_moved`, `agent_working`, `agent_waiting`, `handoff`, `node_status`, `artifact_added`, `milestone`.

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

## Dormant / waiting bots

`agent_waiting` parks a bot in a persistent **Dormant · Waiting** state. The state lives in the D1 event log, so it survives reloads and shows up in replay. It needs a known `agentId` and `waitingOn` (or `note`). Optional fields: `nodeId` (dock the bot on a waiting gate node), `taskLabel` (what the bot does once the wait ends) and `note` (context such as `Gmail watcher armed`).

```json
{
  "type": "agent_waiting",
  "agentId": "vega",
  "nodeId": "nebius-key-wait",
  "waitingOn": "Nebius API key",
  "taskLabel": "live Nemotron inference on BallotSight",
  "note": "Gmail watcher armed"
}
```

The reducer gives every bot a derived `state` (`idle`, `working`, `waiting`, `blocked`, `done`), plus `waitingOn`, `taskLabel`, `note` and `stateSince`. `stateSince` is the timestamp of the event that put the bot in its current state. Any later `agent_working`, `agent_moved`, handoff, or node `done`/`blocked` event on the bot's node ends the wait. Nodes also accept `status: "waiting"`.

The crew strip and the canvas bot pills show `Dormant · Waiting on <waitingOn>` with a live elapsed timer. The timer ticks every second in Live mode. In Replay it shows how long the bot had waited by the scrubbed event. When at least one bot is waiting, a banner above the crew strip is built from reducer state, for example `Crew dormant — waiting on Nebius API key (Gmail watcher armed)`. Events recorded before this feature replay unchanged.

## Tests

```bash
npm test        # reducer tests: dormant/waiting transitions + replay compatibility
npm run typecheck
```

## Mobile

At 900px wide and below, the header is compacted, the inspector starts collapsed and opens as an overlay from the **‹ Inspector** button, and the replay bar wraps. The crew strip shows all five bots in a two-column grid. On short phones (height 760px or less) it becomes a swipeable strip of full-size cards. When dormant bots are waiting on a small screen, the graph opens centered on their waiting node.
