// Reducer tests for the dormant/waiting state and replay compatibility.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crewWaitSummary, foldEvents, formatElapsed } from "../src/lib/reduce";
import { normalizeIngest } from "../src/lib/ingest";
import type { BoardEvent } from "../src/lib/types";

let nextId = 1000;
function ev(partial: Partial<BoardEvent> & { type: BoardEvent["type"] }): BoardEvent {
  nextId += 1;
  return {
    id: nextId,
    ts: partial.ts ?? "2026-12-21T20:00:00.000Z",
    project: partial.project ?? "ops",
    nodeId: partial.nodeId ?? null,
    agentId: partial.agentId ?? null,
    payload: partial.payload ?? {},
    type: partial.type,
  };
}

const history = (JSON.parse(
  readFileSync("tests/fixtures-live-events-before-dormant.json", "utf8"),
) as { events: BoardEvent[] }).events;

const CREW = ["atlas", "vega", "forge", "pulse", "aegis"];

test("existing history still folds: every bot idle/done, nobody waiting, no banner", () => {
  assert.equal(history.length, 128);
  const state = foldEvents(history);
  assert.equal(state.agents.length, 5);
  for (const agent of state.agents) {
    assert.equal(agent.working, false, agent.id);
    assert.equal(agent.action, "Complete", agent.id);
    assert.equal(agent.state, "done", agent.id);
    assert.equal(agent.waitingOn, null, agent.id);
  }
  assert.equal(state.nodes.length, 22);
  assert.equal(crewWaitSummary(state).banner, null);
});

test("replay of existing history is unchanged at every scrubber position", () => {
  for (let i = -1; i < history.length; i += 1) {
    const state = foldEvents(history, i);
    for (const agent of state.agents) {
      // Derived state must agree with the legacy working flag on old events.
      if (agent.working) assert.equal(agent.state, "working");
      else assert.notEqual(agent.state, "waiting");
      assert.equal(agent.waitingOn, null);
    }
    assert.equal(crewWaitSummary(state).banner, null);
  }
});

test("agent_waiting parks a bot with blocker, next task, note and start time", () => {
  const state = foldEvents([
    ...history,
    ev({ type: "node_created", nodeId: "nebius-key-wait", payload: { title: "Nebius API Key Approval", status: "waiting" } }),
    ev({
      type: "agent_waiting",
      nodeId: "nebius-key-wait",
      agentId: "vega",
      ts: "2026-12-21T20:50:00.000Z",
      payload: { waitingOn: "Nebius API key", taskLabel: "live Nemotron inference on BallotSight", note: "Gmail watcher armed" },
    }),
  ]);
  const vega = state.agents.find((a) => a.id === "vega")!;
  assert.equal(vega.state, "waiting");
  assert.equal(vega.working, false);
  assert.equal(vega.nodeId, "nebius-key-wait");
  assert.equal(vega.waitingOn, "Nebius API key");
  assert.equal(vega.taskLabel, "live Nemotron inference on BallotSight");
  assert.equal(vega.note, "Gmail watcher armed");
  assert.equal(vega.stateSince, "2026-12-21T20:50:00.000Z");
  const gate = state.nodes.find((n) => n.id === "nebius-key-wait")!;
  assert.equal(gate.status, "waiting");
  assert.deepEqual(gate.agentIds, ["vega"]);
  const summary = crewWaitSummary(state);
  assert.equal(summary.allWaiting, false);
  assert.equal(summary.banner, "1 of 5 bots dormant — waiting on Nebius API key (Gmail watcher armed)");
});

test("all five bots waiting produces the crew banner; a repeat wait keeps the start time", () => {
  const waits = CREW.map((id) =>
    ev({
      type: "agent_waiting",
      nodeId: "nebius-key-wait",
      agentId: id,
      ts: "2026-12-21T20:50:00.000Z",
      payload: { waitingOn: "Nebius API key approval", note: "Gmail watcher armed", taskLabel: "next" },
    }),
  );
  const repeat = ev({
    type: "agent_waiting",
    agentId: "atlas",
    ts: "2026-12-21T21:10:00.000Z",
    payload: { waitingOn: "Nebius API key approval", note: "Gmail watcher armed" },
  });
  const state = foldEvents([
    ...history,
    ev({ type: "node_created", nodeId: "nebius-key-wait", payload: { title: "Nebius API Key Approval", status: "waiting" } }),
    ...waits,
    repeat,
  ]);
  assert.ok(state.agents.every((a) => a.state === "waiting"));
  assert.equal(state.agents.find((a) => a.id === "atlas")!.stateSince, "2026-12-21T20:50:00.000Z");
  assert.equal(
    crewWaitSummary(state).banner,
    "Crew dormant — waiting on Nebius API key approval (Gmail watcher armed)",
  );
  // Scrubbing back before the wait shows the earlier state (replay compatibility).
  const before = foldEvents([...history, ...waits], history.length - 1);
  assert.ok(before.agents.every((a) => a.state !== "waiting"));
});

test("work resumes: agent_working, agent_moved and node done clear the waiting state", () => {
  const base = [
    ...history,
    ev({ type: "node_created", nodeId: "nebius-key-wait", payload: { title: "Nebius API Key Approval", status: "waiting" } }),
    ...CREW.map((id) => ev({ type: "agent_waiting", nodeId: "nebius-key-wait", agentId: id, payload: { waitingOn: "Nebius API key" } })),
  ];
  const resumed = foldEvents([
    ...base,
    ev({ type: "agent_working", nodeId: "nebius-cutover", agentId: "atlas", ts: "2026-12-22T01:00:00.000Z", payload: { action: "Running cutover", title: "Cutover" } }),
  ]);
  const atlas = resumed.agents.find((a) => a.id === "atlas")!;
  assert.equal(atlas.state, "working");
  assert.equal(atlas.waitingOn, null);
  assert.equal(atlas.stateSince, "2026-12-22T01:00:00.000Z");
  assert.equal(crewWaitSummary(resumed).banner, "4 of 5 bots dormant — waiting on Nebius API key");

  const moved = foldEvents([...base, ev({ type: "agent_moved", nodeId: "ops-mission", agentId: "pulse", payload: {} })]);
  assert.equal(moved.agents.find((a) => a.id === "pulse")!.state, "idle");

  const done = foldEvents([...base, ev({ type: "node_status", nodeId: "nebius-key-wait", payload: { status: "done" } })]);
  assert.ok(done.agents.every((a) => a.state === "done" && a.waitingOn === null));
  assert.equal(crewWaitSummary(done).banner, null);
});

test("ingest accepts agent_waiting and validates it", () => {
  const ok = normalizeIngest({ type: "agent_waiting", agentId: "forge", nodeId: "nebius-key-wait", waitingOn: "Nebius API key", taskLabel: "live Nemotron inference on ClaimCheck" });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.event.payload.waitingOn, "Nebius API key");
    assert.equal(ok.event.payload.taskLabel, "live Nemotron inference on ClaimCheck");
    assert.equal(ok.event.agentId, "forge");
  }
  assert.equal(normalizeIngest({ type: "agent_waiting", agentId: "forge" }).ok, false);
  assert.equal(normalizeIngest({ type: "agent_waiting", agentId: "nobody", waitingOn: "x" }).ok, false);
  // Old event types still validate.
  assert.equal(normalizeIngest({ type: "agent_working", agentId: "forge", nodeId: "cc-1" }).ok, true);
});

test("formatElapsed", () => {
  assert.equal(formatElapsed(45_000), "45s");
  assert.equal(formatElapsed(125_000), "2m 05s");
  assert.equal(formatElapsed(3_840_000), "1h 04m");
  assert.equal(formatElapsed(90_000_000), "1d 1h");
  assert.equal(formatElapsed(-5), "0s");
});
