"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BotMark } from "./BotMark";
import { edgePath, layoutNodes, NODE_H, NODE_W } from "@/lib/layout";
import { AGENTS, PROJECT_LABEL } from "@/lib/roster";
import { formatElapsed } from "@/lib/reduce";
import type { AgentLive, BoardState, GraphNode } from "@/lib/types";

interface Spark {
  id: number;
  from: string;
  to: string;
  t: number;
}


const STATUS_LABEL: Record<string, string> = {
  queued: "Queued",
  active: "Active",
  handoff: "Handoff",
  done: "Done",
  blocked: "Blocked",
  waiting: "Waiting",
};

/** Label above each bot: live action while working, otherwise where it is and that node's status. */
export function botPill(working: boolean, action: string, node: GraphNode | undefined): string {
  if (working) return action || node?.title || "Working";
  if (!node) return "Standing by";
  const label = STATUS_LABEL[node.status] ?? node.status;
  return `${label} · ${node.title}`;
}

/** Pill for a dormant bot: "Dormant · Waiting on Nebius API key · 2m 05s". */
export function waitingPill(agent: Pick<AgentLive, "waitingOn">, elapsed: string | null): string {
  return "Dormant · Waiting on " + (agent.waitingOn || "an external trigger") + (elapsed ? " · " + elapsed : "");
}

/** Elapsed since an ISO start, measured against nowIso (wall clock in Live, replay position in Replay). */
export function sinceLabel(since: string | null, nowIso: string): string | null {
  if (!since) return null;
  const start = Date.parse(since);
  const end = Date.parse(nowIso);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return formatElapsed(end - start);
}

function elapsedLabel(node: GraphNode, nowIso: string): string {
  const end = node.doneAt ?? nowIso;
  const start = node.activeAt ?? node.createdAt;
  const ms = Math.max(0, new Date(end).getTime() - new Date(start).getTime());
  const mins = Math.round(ms / 60000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

function ProgressRing({ value, color }: { value: number; color: string }) {
  const r = 11;
  const c = 2 * Math.PI * r;
  return (
    <svg className="ring" viewBox="0 0 28 28" aria-hidden>
      <circle cx="14" cy="14" r={r} fill="none" stroke="#243044" strokeWidth="3" />
      <circle
        cx="14"
        cy="14"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="3"
        strokeDasharray={`${c * value} ${c}`}
        strokeLinecap="round"
        transform="rotate(-90 14 14)"
      />
    </svg>
  );
}

export function GraphCanvas({
  state,
  nowIso,
  selectedId,
  filter,
  handoff,
  mode = "live",
  onSelect,
}: {
  state: BoardState;
  nowIso: string;
  selectedId: string | null;
  filter: "all" | "ops" | "ballotsight" | "claimcheck";
  handoff: { from: string; to: string; nonce: number } | null;
  /** Live: timers tick with the wall clock. Replay: timers are measured at the scrubbed event. */
  mode?: "live" | "replay";
  onSelect: (id: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 16, y: 8, k: 0.8 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitted = useRef(false);
  const interacted = useRef(false);
  const focusKey = useRef<string | null>(null);
  const focusAgents = useRef(state.agents);
  focusAgents.current = state.agents;
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const known = useRef(new Set<string>());
  const [spawned, setSpawned] = useState<Set<string>>(new Set());
  const poses = useRef(new Map<string, { x: number; y: number }>());
  const [, setFrame] = useState(0);
  const [sparks, setSparks] = useState<Spark[]>([]);

  const visibleNodes = useMemo(
    () => state.nodes.filter((node) => filter === "all" || node.project === filter),
    [state.nodes, filter],
  );
  const layout = useMemo(() => layoutNodes(state.nodes), [state.nodes]);

  useEffect(() => {
    const next = new Set<string>();
    for (const node of state.nodes) {
      if (!known.current.has(node.id)) next.add(node.id);
      known.current.add(node.id);
    }
    if (next.size) {
      setSpawned(next);
      const timer = window.setTimeout(() => setSpawned(new Set()), 520);
      return () => window.clearTimeout(timer);
    }
  }, [state.nodes]);

  useEffect(() => {
    if (!handoff) return;
    setSparks((current) => [...current, { id: handoff.nonce, from: handoff.from, to: handoff.to, t: 0 }]);
  }, [handoff]);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      let moving = false;
      for (const agent of state.agents) {
        const nodeId = agent.nodeId;
        const point = nodeId ? layout.positions.get(nodeId) : null;
        const mates = state.agents.filter((other) => other.nodeId === nodeId);
        const index = Math.max(0, mates.findIndex((other) => other.id === agent.id));
        // Dormant bots carry wide "Dormant · Waiting on …" pills; spread them so the pills don't overlap.
        const spacing = mates.length > 1 && mates.every((other) => other.state === "waiting") ? 62 : 48;
        const target = point
          ? { x: point.x + 42 + index * spacing, y: point.y + 8 }
          : { x: 120 + index * 64, y: 36 };
        const pose = poses.current.get(agent.id) ?? { ...target };
        pose.x += (target.x - pose.x) * 0.12;
        pose.y += (target.y - pose.y) * 0.12;
        if (Math.hypot(target.x - pose.x, target.y - pose.y) > 0.4) moving = true;
        poses.current.set(agent.id, pose);
      }
      setSparks((current) => {
        if (current.length === 0) return current;
        moving = true;
        return current
          .map((spark) => ({ ...spark, t: spark.t + 0.035 }))
          .filter((spark) => spark.t < 1);
      });
      if (moving) setFrame((n) => n + 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state.agents, layout, sparks.length]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => {
      const k = Math.min(1.05, Math.max(0.42, Math.min((el.clientWidth - 20) / layout.width, (el.clientHeight - 16) / layout.height)));
      let x = Math.max(8, (el.clientWidth - layout.width * k) / 2);
      let y = Math.max(4, (el.clientHeight - layout.height * k) / 2);
      // Small screens can't fit the whole graph at a readable zoom: center on the node where dormant bots wait.
      const waitingNodes = [...new Set(focusAgents.current.filter((a) => a.state === "waiting" && a.nodeId).map((a) => a.nodeId as string))];
      if (waitingNodes.length === 1 && layout.width * k > el.clientWidth - 16) {
        const point = layout.positions.get(waitingNodes[0]);
        if (point) {
          x = el.clientWidth / 2 - (point.x + NODE_W / 2) * k;
          y = Math.min(y, 28 - point.y * k + 70);
          x = Math.min(8, x);
        }
      }
      setView({ k, x, y });
    };
    // Focus once when dormant bots first appear (e.g. live events arrive after load), unless the viewer panned/zoomed.
    const waitingIds = state.agents.filter((a) => a.state === "waiting").map((a) => a.id + "@" + a.nodeId).join(",");
    if (fitted.current && waitingIds && focusKey.current !== waitingIds && !interacted.current && el.clientHeight > 40) {
      focusKey.current = waitingIds;
      fit();
    }
    if (!waitingIds) focusKey.current = null;
    if (!fitted.current && el.clientHeight > 40) {
      fit();
      fitted.current = true;
      const waitingIds = state.agents.filter((a) => a.state === "waiting").map((a) => a.id + "@" + a.nodeId).join(",");
      if (waitingIds) focusKey.current = waitingIds;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      interacted.current = true;
      const current = viewRef.current;
      const nextK = Math.min(1.8, Math.max(0.4, current.k * (event.deltaY > 0 ? 0.88 : 1.14)));
      const wx = (mx - current.x) / current.k;
      const wy = (my - current.y) / current.k;
      setView({ k: nextK, x: mx - wx * nextK, y: my - wy * nextK });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    const observer = new ResizeObserver(() => {
      if (el.clientHeight > 40) fit();
    });
    observer.observe(el);
    return () => {
      el.removeEventListener("wheel", onWheel);
      observer.disconnect();
    };
  }, [layout.width, layout.height, state.agents]);

  const visibleIds = new Set(visibleNodes.map((node) => node.id));

  return (
    <div
      ref={wrapRef}
      className="canvas-wrap"
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest(".node")) return;
        interacted.current = true;
        drag.current = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        setView((current) => ({
          ...current,
          x: drag.current!.vx + (event.clientX - drag.current!.x),
          y: drag.current!.vy + (event.clientY - drag.current!.y),
        }));
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
    >
      <div
        className="world"
        style={{
          width: layout.width,
          height: layout.height,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
        }}
      >
        {layout.lanes
          .filter((lane) => filter === "all" || lane.project === filter)
          .map((lane) => (
            <div
              key={lane.project}
              className="lane"
              style={{ top: lane.y, height: lane.height, width: layout.width - 48 }}
            >
              <label>{PROJECT_LABEL[lane.project]}</label>
            </div>
          ))}
        <svg width={layout.width} height={layout.height} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
          {state.edges
            .filter((edge) => visibleIds.has(edge.from) && visibleIds.has(edge.to))
            .map((edge) => {
              const from = layout.positions.get(edge.from);
              const to = layout.positions.get(edge.to);
              if (!from || !to) return null;
              return (
                <path
                  key={edge.id}
                  d={edgePath(from, to)}
                  fill="none"
                  stroke="#3d5274"
                  strokeWidth="2"
                />
              );
            })}
        </svg>
        {visibleNodes.map((node) => {
          const point = layout.positions.get(node.id);
          if (!point) return null;
          const color = node.project === "ops" ? "#5ec8ff" : node.project === "ballotsight" ? "#b69cff" : "#ff9a4a";
          return (
            <button
              key={node.id}
              className={`node ${selectedId === node.id ? "selected" : ""} ${spawned.has(node.id) ? "spawn" : ""}`}
              style={{ left: point.x, top: point.y }}
              onClick={() => onSelect(node.id)}
            >
              <div className="meta">
                <span className="badge" style={{ background: `${color}22`, color }}>{PROJECT_LABEL[node.project]}</span>
                <span className={`status ${node.status}`}>{node.status}</span>
              </div>
              <h3>{node.title}</h3>
              <footer>
                <span>{node.agentIds.map((id) => AGENTS.find((agent) => agent.id === id)?.name).filter(Boolean).join(" · ") || "Unassigned"}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {elapsedLabel(node, nowIso)}
                  <span>{Math.round(node.progress * 100)}%</span>
                  <ProgressRing value={node.progress} color={color} />
                </span>
              </footer>
            </button>
          );
        })}
        {state.agents.map((agent) => {
          if (filter !== "all" && agent.nodeId && !visibleIds.has(agent.nodeId)) return null;
          const def = AGENTS.find((item) => item.id === agent.id);
          const pose = poses.current.get(agent.id);
          if (!def || !pose) return null;
          const node = agent.nodeId ? state.nodes.find((item) => item.id === agent.nodeId) : undefined;
          const mates = state.agents.filter((other) => other.nodeId === agent.nodeId);
          const mateIndex = Math.max(0, mates.findIndex((other) => other.id === agent.id));
          // Several bots parked on one node: stack each dormant pill on its own row just below the node,
          // so the pills never cover the node above, the bots, or run off the left edge.
          const stagger = mates.length > 1 && mates.every((other) => other.state === "waiting");
          // Pick the side of the node with no neighbouring node on the same row for the stacked pills.
          const anchor = node ? layout.positions.get(node.id) : undefined;
          const rowMates = anchor ? state.nodes.filter((other) => other.id !== node!.id && Math.abs((layout.positions.get(other.id)?.y ?? -9999) - anchor.y) < 4) : [];
          const rightBlocked = Boolean(anchor) && rowMates.some((other) => (layout.positions.get(other.id)?.x ?? 0) > anchor!.x);
          const leftBlocked = !anchor || anchor.x < NODE_W || rowMates.some((other) => (layout.positions.get(other.id)?.x ?? 0) < anchor!.x);
          const pillSide: "right" | "left" | "below" = !rightBlocked ? "right" : !leftBlocked ? "left" : "below";
          const waiting = agent.state === "waiting";
          const elapsed = sinceLabel(agent.stateSince, nowIso);
          const pill = waiting ? waitingPill(agent, elapsed) : botPill(agent.working, agent.action, node);
          const title = waiting
            ? def.name + ": dormant, waiting on " + (agent.waitingOn || "an external trigger") + (agent.taskLabel ? ". Next: " + agent.taskLabel : "") + (agent.stateSince ? ". Waiting since " + agent.stateSince : "")
            : pill;
          return (
            <div key={agent.id} className={`bot ${agent.working ? "working" : ""} ${waiting ? "waiting" : ""}`} data-mode={mode} style={{ left: pose.x, top: pose.y }}>
              <div
                className={`action-pill ${waiting ? "waiting" : agent.working ? "active" : "idle"}`}
                style={waiting && stagger ? (pillSide === "below" ? { top: 192 + mateIndex * 21, left: 0, transform: "none" } : pillSide === "right" ? { top: 4 + mateIndex * 21, left: 34, transform: "none" } : { top: 4 + mateIndex * 21, left: "auto", right: 34, transform: "none" }) : agent.working && !waiting ? { borderColor: def.color } : undefined}
                title={title}
              >
                {waiting ? <span className="wait-dot" aria-hidden /> : null}
                {pill}
              </div>
              <BotMark color={def.color} working={agent.working && !waiting} waiting={waiting} />
              <div className="bot-name" style={{ color: def.color }}>{def.name}</div>
            </div>
          );
        })}
        {sparks.map((spark) => {
          const from = layout.positions.get(spark.from);
          const to = layout.positions.get(spark.to);
          if (!from || !to) return null;
          const x = from.x + NODE_W / 2 + (to.x - from.x) * spark.t;
          const y = from.y + NODE_H / 2 + (to.y - from.y) * spark.t - Math.sin(spark.t * Math.PI) * 36;
          return <div key={spark.id} className="spark" style={{ left: x, top: y }} />;
        })}
      </div>
      <div className="hint">Drag to pan · scroll to zoom · click a node to inspect</div>
    </div>
  );
}
