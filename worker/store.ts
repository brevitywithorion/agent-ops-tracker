import { AGENTS } from "../src/lib/roster";
import { foldEvents, projectStats } from "../src/lib/reduce";
import { SEED_EVENTS } from "../src/lib/seed-events";
import type { NormalizedEvent } from "../src/lib/ingest";
import type { BoardEvent, BoardState, EventPayload, ProjectStat } from "../src/lib/types";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  INGEST_API_KEY?: string;
}

interface EventRow {
  id: number;
  ts: string;
  type: BoardEvent["type"];
  project: BoardEvent["project"];
  node_id: string | null;
  agent_id: string | null;
  payload: string | null;
}

const SCHEMA = [
  `create table if not exists agents (
    id text primary key,
    name text not null,
    role text not null,
    title text not null,
    color text not null
  )`,
  `create table if not exists events (
    id integer primary key autoincrement,
    ts text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    type text not null,
    project text,
    node_id text,
    agent_id text,
    payload text not null default '{}'
  )`,
  `create table if not exists seed_state (
    id integer primary key check (id = 1),
    done integer not null default 0
  )`,
  `insert into seed_state (id, done) values (1, 0) on conflict (id) do nothing`,
  `create index if not exists events_ts_idx on events (ts, id)`,
];

function iso(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function payloadOf(value: string | null): EventPayload {
  if (!value) return {};
  try {
    return JSON.parse(value) as EventPayload;
  } catch {
    return {};
  }
}

function mapEvent(row: EventRow): BoardEvent {
  return {
    id: Number(row.id),
    ts: iso(row.ts),
    type: row.type,
    project: row.project,
    nodeId: row.node_id,
    agentId: row.agent_id,
    payload: payloadOf(row.payload),
  };
}

let ready: Promise<void> | null = null;

/** Creates the schema and seeds the Day-1 history once. Safe to call on every request and concurrently. */
export function ensureReady(db: D1Database): Promise<void> {
  ready ??= boot(db).catch((error: unknown) => {
    ready = null;
    throw error;
  });
  return ready;
}

async function boot(db: D1Database): Promise<void> {
  await db.batch(SCHEMA.map((statement) => db.prepare(statement)));

  // Claim the seed slot. Seed events get fixed ids 1..N with INSERT OR IGNORE, so even a
  // concurrent or retried boot can never duplicate them.
  await db.prepare("update seed_state set done = 1 where id = 1 and done = 0").run();
  const count = await db.prepare("select count(*) as n from events").first<{ n: number }>();
  if (Number(count?.n ?? 0) === 0) {
    const statements = AGENTS.map((agent) =>
      db
        .prepare(
          `insert into agents (id, name, role, title, color) values (?, ?, ?, ?, ?)
           on conflict (id) do nothing`,
        )
        .bind(agent.id, agent.name, agent.role, agent.title, agent.color),
    );
    SEED_EVENTS.forEach((event, index) => {
      statements.push(
        db
          .prepare(
            `insert or ignore into events (id, ts, type, project, node_id, agent_id, payload)
             values (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            index + 1,
            event.ts,
            event.type,
            event.project ?? null,
            event.nodeId ?? null,
            event.agentId ?? null,
            JSON.stringify(event.payload ?? {}),
          ),
      );
    });
    await db.batch(statements);
  }
}

async function listEventsRaw(db: D1Database, after = 0): Promise<BoardEvent[]> {
  const { results } = await db
    .prepare(
      `select id, ts, type, project, node_id, agent_id, payload
       from events
       where id > ?
       order by id asc
       limit 2000`,
    )
    .bind(after)
    .all<EventRow>();
  return results.map(mapEvent);
}

export async function listEvents(db: D1Database, after = 0): Promise<BoardEvent[]> {
  await ensureReady(db);
  return listEventsRaw(db, after);
}

export async function latestEventId(db: D1Database): Promise<number> {
  const row = await db.prepare("select max(id) as id from events").first<{ id: number | null }>();
  return Number(row?.id ?? 0);
}

export async function appendEvents(db: D1Database, events: NormalizedEvent[]): Promise<BoardEvent[]> {
  await ensureReady(db);
  const inserted: BoardEvent[] = [];
  for (const event of events) {
    const row = await db
      .prepare(
        `insert into events (ts, type, project, node_id, agent_id, payload)
         values (coalesce(?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ?, ?, ?, ?, ?)
         returning id, ts, type, project, node_id, agent_id, payload`,
      )
      .bind(
        event.ts,
        event.type,
        event.project,
        event.nodeId,
        event.agentId,
        JSON.stringify(event.payload ?? {}),
      )
      .first<EventRow>();
    if (row) inserted.push(mapEvent(row));
  }
  return inserted;
}

export async function clearDemoEvents(db: D1Database): Promise<number> {
  await ensureReady(db);
  const { results } = await db
    .prepare("delete from events where coalesce(json_extract(payload, '$.demo'), 0) in (1, 'true') returning id")
    .all<{ id: number }>();
  return results.length;
}

export async function readBoard(db: D1Database): Promise<{
  state: BoardState;
  stats: ProjectStat[];
  events: BoardEvent[];
  latestId: number;
  eventCount: number;
}> {
  const events = await listEvents(db);
  const state = foldEvents(events);
  return {
    state,
    stats: projectStats(state),
    events,
    latestId: events.at(-1)?.id ?? 0,
    eventCount: events.length,
  };
}
