-- Cloudflare D1 (SQLite) schema for Agent Ops Tracker.
-- Applied automatically by the Worker on first request (idempotent), or manually with:
--   npx wrangler d1 execute agent-ops-tracker-db --remote --file migrations/0001_init.sql

create table if not exists agents (
  id text primary key,
  name text not null,
  role text not null,
  title text not null,
  color text not null
);

create table if not exists events (
  id integer primary key autoincrement,
  ts text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  type text not null,
  project text,
  node_id text,
  agent_id text,
  payload text not null default '{}'
);

create table if not exists seed_state (
  id integer primary key check (id = 1),
  done integer not null default 0
);

insert into seed_state (id, done) values (1, 0)
on conflict (id) do nothing;

create index if not exists events_ts_idx on events (ts, id);
