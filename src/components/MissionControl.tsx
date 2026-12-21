"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GraphCanvas } from "./GraphCanvas";
import { crewWaitSummary, foldEvents, formatElapsed, projectStats } from "@/lib/reduce";
import { sinceLabel } from "./GraphCanvas";
import { AGENTS, DEADLINE_ISO, DEADLINE_LABEL, PROJECT_LABEL } from "@/lib/roster";
import type { BoardEvent, ProjectId } from "@/lib/types";

type Mode = "live" | "replay";
type Filter = "all" | ProjectId;

function formatCountdown(now: number): string {
  const delta = new Date(DEADLINE_ISO).getTime() - now;
  if (delta <= 0) return "Deadline reached";
  const days = Math.floor(delta / 86400000);
  const hours = Math.floor((delta % 86400000) / 3600000);
  const mins = Math.floor((delta % 3600000) / 60000);
  return `${days}d ${hours}h ${mins}m`;
}

function eventTitle(event: BoardEvent): string {
  if (event.payload.title) return event.payload.title;
  if (event.type === "agent_waiting") {
    const on = event.payload.waitingOn || event.payload.note || "an external trigger";
    return (event.agentId ?? "bot") + " dormant · waiting on " + on + (event.payload.taskLabel ? " → " + event.payload.taskLabel : "");
  }
  if (event.payload.action) return event.payload.action;
  if (event.payload.artifactLabel) return event.payload.artifactLabel;
  if (event.payload.note) return event.payload.note;
  if (event.payload.status) return `${event.nodeId ?? "Node"} → ${event.payload.status}`;
  return event.type;
}

export function MissionControl() {
  const [events, setEvents] = useState<BoardEvent[]>([]);
  const [cursor, setCursor] = useState(-1);
  const [mode, setMode] = useState<Mode>("live");
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(true);
  const [tab, setTab] = useState<"feed" | "node" | "bots">("feed");
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [dev, setDev] = useState(false);
  const [handoff, setHandoff] = useState<{ from: string; to: string; nonce: number } | null>(null);
  const modeRef = useRef(mode);
  const eventsRef = useRef<BoardEvent[]>(events);
  const latestIdRef = useRef(0);
  const inFlightRef = useRef(false);
  modeRef.current = mode;
  eventsRef.current = events;
  latestIdRef.current = Math.max(latestIdRef.current, events.at(-1)?.id ?? 0);

  const visibleEvents = events;
  // In LIVE mode the cursor is always pinned to the newest event.
  const viewCursor = mode === "live" ? events.length - 1 : cursor;
  const state = useMemo(() => foldEvents(visibleEvents, viewCursor), [visibleEvents, viewCursor]);
  const stats = useMemo(() => projectStats(state), [state]);
  const current = viewCursor >= 0 ? visibleEvents[viewCursor] : null;
  const nowIso = mode === "live"
    ? new Date(now ?? Date.parse(current?.ts ?? "2026-12-21T18:24:00.000Z")).toISOString()
    : (current?.ts ?? "2026-12-21T18:24:00.000Z");

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/events", { cache: "no-store" });
        if (!response.ok) throw new Error("Could not load events");
        const data = (await response.json()) as { events: BoardEvent[] };
        if (cancelled) return;
        setEvents((currentEvents) => mergeEvents(currentEvents, data.events));
        setCursor(data.events.length - 1);
        setError(null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Load failed");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // One stable 2.5s poll for the lifetime of the page. It reads the newest event id from a ref,
  // so new events never restart the timer, and it keeps fetching during Replay so LIVE is current
  // the moment it is selected again.
  useEffect(() => {
    let cancelled = false;
    async function poll() {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      try {
        const last = latestIdRef.current;
        const response = await fetch(`/api/events?after=${last}`, { cache: "no-store" });
        if (!response.ok || cancelled) return;
        const data = (await response.json()) as { events: BoardEvent[]; latestId?: number };
        if (!Array.isArray(data.events) || data.events.length === 0) return;
        const newest = data.events.at(-1)?.id ?? 0;
        latestIdRef.current = Math.max(latestIdRef.current, newest, data.latestId ?? 0);
        setEvents((currentEvents) => mergeEvents(currentEvents, data.events));
      } catch {
        /* live poll retries on the next interval */
      } finally {
        inFlightRef.current = false;
      }
    }
    const timer = window.setInterval(() => void poll(), 2500);
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  useEffect(() => {
    if (mode !== "live") return;
    setCursor(events.length - 1);
  }, [events.length, mode]);

  useEffect(() => {
    if (!current || current.type !== "handoff") return;
    const from = current.payload.fromNodeId;
    const to = current.payload.toNodeId;
    if (from && to) setHandoff({ from, to, nonce: current.id });
  }, [current]);

  useEffect(() => {
    if (mode !== "replay" || !playing) return;
    const timer = window.setInterval(() => {
      setCursor((index) => {
        if (index >= events.length - 1) {
          setPlaying(false);
          return index;
        }
        return index + 1;
      });
    }, Math.max(80, 900 / speed));
    return () => window.clearInterval(timer);
  }, [mode, playing, speed, events.length]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === " ") {
        event.preventDefault();
        setMode("replay");
        setPlaying((value) => !value);
      } else if (event.key === "ArrowRight") {
        setMode("replay");
        setPlaying(false);
        setCursor((index) => Math.min(events.length - 1, index + 1));
      } else if (event.key === "ArrowLeft") {
        setMode("replay");
        setPlaying(false);
        setCursor((index) => Math.max(-1, index - 1));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [events.length]);

  const selected = state.nodes.find((node) => node.id === selectedId) ?? null;
  const nodeEvents = selected
    ? visibleEvents.slice(0, viewCursor + 1).filter((event) => event.nodeId === selected.id || event.payload.toNodeId === selected.id || event.payload.fromNodeId === selected.id)
    : [];

  function jumpTo(index: number) {
    setMode("replay");
    setPlaying(false);
    setCursor(index);
    const event = events[index];
    if (event?.nodeId) {
      setSelectedId(event.nodeId);
      setTab("node");
    }
  }

  async function simulate(kind: "handoff" | "spawn" | "clear") {
    const response = await fetch("/api/simulate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind }),
    });
    if (!response.ok) {
      setError("Dev action needs a signed-in viewer");
      return;
    }
    const refreshed = await fetch("/api/events", { cache: "no-store" });
    const data = (await refreshed.json()) as { events: BoardEvent[] };
    setEvents(data.events);
    setMode("live");
    setCursor(data.events.length - 1);
  }

  // Phones: start with the inspector collapsed so the crew strip and graph are visible.
  useEffect(() => {
    if (window.matchMedia("(max-width: 900px)").matches) setDrawer(false);
  }, []);

  const wait = crewWaitSummary(state);
  const crewWaitElapsed = wait.since && nowIso ? (() => {
    const ms = Date.parse(nowIso) - Date.parse(wait.since);
    return Number.isNaN(ms) ? null : formatElapsed(ms);
  })() : null;

  const milestones = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.type === "milestone" || event.type === "node_status" && event.payload.status === "done");

  return (
    <div className="mission">
      <header className="header">
        <div className="brand">
          <h1>Nebius Hackathon — Agent Ops</h1>
          <p>BallotSight · ClaimCheck · Day-1 replay</p>
        </div>
        <div className="progress-row">
          {stats.filter((stat) => stat.project !== "ops").concat(stats.filter((stat) => stat.project === "ops")).map((stat) => (
            <div className="meter" key={stat.project}>
              <span>
                <em>{stat.project === "ops" ? "Ops" : stat.label}</em>
                <em>{stat.done}/{stat.total || 0}</em>
              </span>
              <i>
                <b
                  style={{
                    width: `${Math.round(stat.progress * 100)}%`,
                    background: stat.project === "ballotsight" ? "#b69cff" : stat.project === "claimcheck" ? "#ff9a4a" : "#5ec8ff",
                  }}
                />
              </i>
            </div>
          ))}
        </div>
        <div className="countdown">
          <strong>{now == null ? "—" : formatCountdown(now)}</strong>
          <small>{DEADLINE_LABEL}</small>
        </div>
      </header>

      <div className="stage">
        <div className="canvas-column">
          {error ? <div className="banner">{error}</div> : null}
          {wait.banner ? (
            <div className="crew-banner" role="status" aria-live="polite">
              <span className="wait-dot" aria-hidden />
              <span className="crew-banner-text">{wait.banner}</span>
              {crewWaitElapsed ? (
                <span className="crew-banner-timer">{mode === "replay" ? "waited " : ""}{crewWaitElapsed}{mode === "replay" ? " by this point in the replay" : " elapsed"}</span>
              ) : null}
            </div>
          ) : null}
          <div className="crew-strip" aria-label="5-bot live crew">
            {AGENTS.map((agent) => {
              const live = state.agents.find((item) => item.id === agent.id);
              const node = state.nodes.find((item) => item.id === live?.nodeId);
              const waiting = live?.state === "waiting";
              const working = Boolean(live?.working) && !waiting;
              const waitElapsed = waiting ? sinceLabel(live?.stateSince ?? null, nowIso) : null;
              const action = working
                ? live?.action || "Working"
                : node
                  ? live?.action && live.action !== "Standing by"
                    ? live.action
                    : "Standing by"
                  : "Standing by";
              return (
                <button
                  key={agent.id}
                  type="button"
                  className={`crew-card ${working ? "working" : ""} ${waiting ? "waiting" : ""} ${node && node.id === selectedId ? "selected" : ""}`}
                  disabled={!node}
                  title={waiting && live ? agent.name + ": dormant, waiting on " + (live.waitingOn || "an external trigger") + (live.taskLabel ? ". Next: " + live.taskLabel : "") : node ? agent.name + ": " + node.title : agent.name + ": standing by"}
                  onClick={() => {
                    if (!node) return;
                    setSelectedId(node.id);
                    setTab("node");
                    setDrawer(true);
                  }}
                >
                  <span className="crew-dot" style={{ background: agent.color }} />
                  <strong className="crew-name" style={{ color: agent.color }}>{agent.name}</strong>
                  <span className={`crew-badge ${waiting ? "waiting" : working ? "working" : ""}`}>{waiting ? "DORMANT · WAITING" : working ? "WORKING" : live?.state === "blocked" ? "BLOCKED" : "IDLE"}</span>
                  <span className="crew-node">{node?.title ?? "Unassigned"}</span>
                  {waiting && live ? (
                    <>
                      <span className="crew-wait">Waiting on {live.waitingOn || "an external trigger"}</span>
                      {live.taskLabel ? <span className="crew-next">Next: {live.taskLabel}</span> : null}
                      <span className="crew-timer" title={live.stateSince ? "Waiting since " + new Date(live.stateSince).toLocaleString() : undefined}>
                        <span className="wait-dot" aria-hidden />
                        {mode === "replay" ? "Waited " : "Waiting "}{waitElapsed ?? "—"}
                        {mode === "replay" ? " by this point" : ""}
                      </span>
                    </>
                  ) : (
                    <span className="crew-action">{action}</span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="canvas-holder">
          <GraphCanvas
            state={state}
            nowIso={nowIso}
            selectedId={selectedId}
            filter={filter}
            handoff={handoff}
            mode={mode}
            onSelect={(id) => {
              setSelectedId(id);
              setTab("node");
              setDrawer(true);
            }}
          />
          </div>
        </div>
        <aside className={`drawer ${drawer ? "" : "closed"}`}>
          <header>
            {drawer ? <strong>Inspector</strong> : null}
            <button className="icon-btn" onClick={() => setDrawer((value) => !value)} aria-label="Toggle inspector">
              {drawer ? "›" : "‹"}
            </button>
          </header>
          {drawer ? (
            <>
              <div className="tabs">
                <button className={tab === "feed" ? "on" : ""} onClick={() => setTab("feed")}>Feed</button>
                <button className={tab === "node" ? "on" : ""} onClick={() => setTab("node")}>Node</button>
                <button className={tab === "bots" ? "on" : ""} onClick={() => setTab("bots")}>Bots</button>
              </div>
              {tab === "feed" ? (
                <div className="feed">
                  {visibleEvents.slice(0, viewCursor + 1).slice().reverse().map((event) => {
                    const index = visibleEvents.findIndex((item) => item.id === event.id);
                    return (
                      <button key={event.id} className={`event ${index === viewCursor ? "on" : ""}`} onClick={() => jumpTo(index)}>
                        <small>#{index + 1} · {event.type}{event.agentId ? ` · ${event.agentId}` : ""}</small>
                        <div>{eventTitle(event)}</div>
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {tab === "node" ? (
                <div className="inspector">
                  {selected ? (
                    <>
                      <p className="muted">{PROJECT_LABEL[selected.project]} · {selected.status}</p>
                      <h2 style={{ margin: "4px 0 8px", fontSize: 18 }}>{selected.title}</h2>
                      <p>{selected.summary || "No summary yet."}</p>
                      <p className="muted">Assigned: {selected.agentIds.join(", ") || "none"}</p>
                      <h3>Artifacts</h3>
                      {selected.artifacts.length === 0 ? <p className="muted">None yet.</p> : null}
                      {selected.artifacts.map((artifact) => (
                        <p key={artifact.id}>
                          {artifact.href ? <a href={artifact.href} target="_blank" rel="noreferrer">{artifact.label}</a> : artifact.label}
                          <br />
                          <span className="muted">{artifact.detail}</span>
                        </p>
                      ))}
                      <h3>Node log</h3>
                      {nodeEvents.map((event) => (
                        <p key={event.id}><span className="muted">#{events.findIndex((item) => item.id === event.id) + 1}</span> {eventTitle(event)}</p>
                      ))}
                    </>
                  ) : (
                    <p className="muted">Click a node to inspect its log, links, and metrics.</p>
                  )}
                </div>
              ) : null}
              {dev ? (
                <div className="tabs">
                  <button onClick={() => void simulate("handoff")}>Simulate handoff</button>
                  <button onClick={() => void simulate("spawn")}>Spawn demo node</button>
                  <button onClick={() => void simulate("clear")}>Clear demo</button>
                </div>
              ) : null}
              {tab === "bots" ? (
                <div className="roster">
                  {AGENTS.map((agent) => {
                    const live = state.agents.find((item) => item.id === agent.id);
                    const node = state.nodes.find((item) => item.id === live?.nodeId);
                    return (
                      <div key={agent.id} style={{ padding: "8px 4px", borderBottom: "1px solid #223049" }}>
                        <strong style={{ color: agent.color }}>{agent.name}</strong>
                        <div className="muted">{agent.role} · {agent.title}</div>
                        <div>{node?.title ?? "Unassigned"}</div>
                        {live?.state === "waiting" ? (
                          <div className="roster-wait">
                            Dormant · Waiting on {live.waitingOn || "an external trigger"}
                            {live.taskLabel ? <><br />Next: {live.taskLabel}</> : null}
                            <br />{mode === "replay" ? "Waited " : "Waiting "}{sinceLabel(live.stateSince, nowIso) ?? "—"}{live.stateSince ? " · since " + new Date(live.stateSince).toLocaleString() : ""}
                          </div>
                        ) : (
                          <div className="muted">{live?.action ?? "Standing by"} · {live?.completed ?? 0} done</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </>
          ) : null}
        </aside>
        {!drawer ? (
          <button type="button" className="drawer-fab" onClick={() => setDrawer(true)} aria-label="Open inspector">
            ‹ Inspector
          </button>
        ) : null}
      </div>

      <footer className="player">
        <button className={mode === "live" ? "on" : ""} onClick={() => { setMode("live"); setPlaying(false); setCursor(events.length - 1); }}>LIVE</button>
        <button className={mode === "replay" ? "on" : ""} onClick={() => { setMode("replay"); setPlaying(false); }}>REPLAY</button>
        <button onClick={() => { setMode("replay"); setPlaying((value) => !value); }}>{playing && mode === "replay" ? "Pause" : "Play"}</button>
        <button onClick={() => { setMode("replay"); setPlaying(false); setCursor((index) => Math.max(-1, index - 1)); }}>Step Back</button>
        <button onClick={() => { setMode("replay"); setPlaying(false); setCursor((index) => Math.min(events.length - 1, index + 1)); }}>Step Forward</button>
        {[1, 2, 5, 10].map((value) => (
          <button key={value} className={speed === value ? "on" : ""} onClick={() => setSpeed(value)}>{value}x</button>
        ))}
        <div className="scrub">
          {milestones.map(({ event, index }) => (
            <span
              key={event.id}
              className="tick"
              style={{ left: `${events.length <= 1 ? 0 : (index / (events.length - 1)) * 100}%` }}
            />
          ))}
          <input
            type="range"
            min={-1}
            max={Math.max(events.length - 1, 0)}
            value={viewCursor}
            aria-label="Timeline scrubber"
            onChange={(event) => {
              setMode("replay");
              setPlaying(false);
              setCursor(Number(event.target.value));
            }}
          />
        </div>
        <span className="muted" style={{ minWidth: 72, fontVariantNumeric: "tabular-nums" }}>
          {Math.max(viewCursor + 1, 0)}/{events.length}
        </span>
        {(["all", "ballotsight", "claimcheck", "ops"] as Filter[]).map((value) => (
          <button key={value} className={`pill ${filter === value ? "on" : ""}`} onClick={() => setFilter(value)}>
            {value === "all" ? "All" : value === "ops" ? "Ops" : PROJECT_LABEL[value]}
          </button>
        ))}
        <button className="pill" onClick={() => setDev((value) => !value)} title="Dev toggle">·</button>
      </footer>
    </div>
  );
}

function mergeEvents(currentEvents: BoardEvent[], incoming: BoardEvent[]): BoardEvent[] {
  const seen = new Set(currentEvents.map((event) => event.id));
  const extra = incoming.filter((event) => !seen.has(event.id));
  if (!extra.length) return currentEvents;
  return [...currentEvents, ...extra].sort((a, b) => a.id - b.id);
}
