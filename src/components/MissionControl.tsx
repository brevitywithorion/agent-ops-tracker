"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GraphCanvas } from "./GraphCanvas";
import { foldEvents, projectStats } from "@/lib/reduce";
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
  const cursorRef = useRef(cursor);
  const modeRef = useRef(mode);
  cursorRef.current = cursor;
  modeRef.current = mode;

  const visibleEvents = events;
  const state = useMemo(() => foldEvents(visibleEvents, cursor), [visibleEvents, cursor]);
  const stats = useMemo(() => projectStats(state), [state]);
  const current = cursor >= 0 ? visibleEvents[cursor] : null;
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
        setEvents(data.events);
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

  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (modeRef.current !== "live") return;
      const last = eventsLastId(cursorRef, events);
      try {
        const response = await fetch(`/api/events?after=${last}`, { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { events: BoardEvent[] };
        if (!data.events.length) return;
        setEvents((currentEvents) => {
          const seen = new Set(currentEvents.map((event) => event.id));
          const extra = data.events.filter((event) => !seen.has(event.id));
          return extra.length ? [...currentEvents, ...extra] : currentEvents;
        });
      } catch {
        /* live poll retries on the next interval */
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [events]);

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
    ? visibleEvents.slice(0, cursor + 1).filter((event) => event.nodeId === selected.id || event.payload.toNodeId === selected.id || event.payload.fromNodeId === selected.id)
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
          <GraphCanvas
            state={state}
            nowIso={nowIso}
            selectedId={selectedId}
            filter={filter}
            handoff={handoff}
            onSelect={(id) => {
              setSelectedId(id);
              setTab("node");
              setDrawer(true);
            }}
          />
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
                  {visibleEvents.slice(0, cursor + 1).slice().reverse().map((event) => {
                    const index = visibleEvents.findIndex((item) => item.id === event.id);
                    return (
                      <button key={event.id} className={`event ${index === cursor ? "on" : ""}`} onClick={() => jumpTo(index)}>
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
                        <div className="muted">{live?.action ?? "Standing by"} · {live?.completed ?? 0} done</div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </>
          ) : null}
        </aside>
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
            value={cursor}
            aria-label="Timeline scrubber"
            onChange={(event) => {
              setMode("replay");
              setPlaying(false);
              setCursor(Number(event.target.value));
            }}
          />
        </div>
        <span className="muted" style={{ minWidth: 72, fontVariantNumeric: "tabular-nums" }}>
          {Math.max(cursor + 1, 0)}/{events.length}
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

function eventsLastId(cursorRef: { current: number }, events: BoardEvent[]): number {
  void cursorRef;
  return events.at(-1)?.id ?? 0;
}
