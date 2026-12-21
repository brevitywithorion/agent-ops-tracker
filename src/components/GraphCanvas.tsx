"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BotMark } from "./BotMark";
import { edgePath, layoutNodes, NODE_H, NODE_W } from "@/lib/layout";
import { AGENTS, PROJECT_LABEL } from "@/lib/roster";
import type { BoardState, GraphNode } from "@/lib/types";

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
};

/** Label above each bot: live action while working, otherwise where it is and that node's status. */
export function botPill(working: boolean, action: string, node: GraphNode | undefined): string {
  if (working) return action || node?.title || "Working";
  if (!node) return "Standing by";
  const label = STATUS_LABEL[node.status] ?? node.status;
  return `${label} · ${node.title}`;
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
  onSelect,
}: {
  state: BoardState;
  nowIso: string;
  selectedId: string | null;
  filter: "all" | "ops" | "ballotsight" | "claimcheck";
  handoff: { from: string; to: string; nonce: number } | null;
  onSelect: (id: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 16, y: 8, k: 0.8 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitted = useRef(false);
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
        const target = point
          ? { x: point.x + 42 + index * 48, y: point.y + 8 }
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
      const x = Math.max(8, (el.clientWidth - layout.width * k) / 2);
      const y = Math.max(4, (el.clientHeight - layout.height * k) / 2);
      setView({ k, x, y });
    };
    if (!fitted.current && el.clientHeight > 40) {
      fit();
      fitted.current = true;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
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
  }, [layout.width, layout.height]);

  const visibleIds = new Set(visibleNodes.map((node) => node.id));

  return (
    <div
      ref={wrapRef}
      className="canvas-wrap"
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest(".node")) return;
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
          const pill = botPill(agent.working, agent.action, node);
          return (
            <div key={agent.id} className={`bot ${agent.working ? "working" : ""}`} style={{ left: pose.x, top: pose.y }}>
              <div
                className={`action-pill ${agent.working ? "active" : "idle"}`}
                style={agent.working ? { borderColor: def.color } : undefined}
                title={pill}
              >
                {pill}
              </div>
              <BotMark color={def.color} working={agent.working} />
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
