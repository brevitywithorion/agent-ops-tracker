import { AGENT_IDS } from "./roster";
import { asId, asProgress, clip, clipMultiline, safeHref } from "./safe";
import {
  EVENT_TYPES,
  PROJECTS,
  STATUSES,
  type AgentLive,
  type AgentState,
  type BoardEvent,
  type BoardState,
  type EventPayload,
  type EventType,
  type GraphEdge,
  type GraphNode,
  type NodeStatus,
  type ProjectId,
  type ProjectStat,
} from "./types";

export function emptyAgents(): AgentLive[] {
  return ["atlas", "vega", "forge", "pulse", "aegis"].map((id) => ({
    id,
    nodeId: null,
    action: "Standing by",
    working: false,
    completed: 0,
    state: "idle",
    waitingOn: null,
    taskLabel: null,
    note: null,
    stateSince: null,
  }));
}

export function emptyState(): BoardState {
  return { nodes: [], edges: [], agents: emptyAgents() };
}

function isProject(value: unknown): value is ProjectId {
  return typeof value === "string" && (PROJECTS as string[]).includes(value);
}

function isStatus(value: unknown): value is NodeStatus {
  return typeof value === "string" && (STATUSES as string[]).includes(value);
}

function isType(value: unknown): value is EventType {
  return typeof value === "string" && (EVENT_TYPES as string[]).includes(value);
}

function nodeById(state: BoardState, id: string): GraphNode | undefined {
  return state.nodes.find((node) => node.id === id);
}

function agentById(state: BoardState, id: string): AgentLive | undefined {
  return state.agents.find((agent) => agent.id === id);
}

function ensureEdge(state: BoardState, from: string, to: string, label: string) {
  if (!from || !to || from === to) return;
  if (!nodeById(state, from) || !nodeById(state, to)) return;
  const id = `${from}->${to}`;
  if (state.edges.some((edge) => edge.id === id)) return;
  const edge: GraphEdge = { id, from, to, label };
  state.edges.push(edge);
}

/**
 * Move a bot into a new derived state. stateSince only advances when the state itself changes,
 * so repeated "still waiting" updates keep the original wait start.
 */
function setAgentState(agent: AgentLive, next: AgentState, ts: string) {
  if (agent.state !== next || !agent.stateSince) agent.stateSince = ts;
  agent.state = next;
  if (next !== "waiting") {
    agent.waitingOn = null;
    agent.note = null;
    if (next !== "idle") agent.taskLabel = null;
  }
}

function detach(state: BoardState, agentId: string) {
  for (const node of state.nodes) {
    node.agentIds = node.agentIds.filter((id) => id !== agentId);
  }
}

function dock(state: BoardState, agentId: string, nodeId: string) {
  const node = nodeById(state, nodeId);
  const agent = agentById(state, agentId);
  if (!node || !agent) return;
  detach(state, agentId);
  agent.nodeId = nodeId;
  if (!node.agentIds.includes(agentId)) node.agentIds.push(agentId);
}

function ensureNode(
  state: BoardState,
  event: BoardEvent,
  id: string,
  fallbackTitle: string,
): GraphNode | null {
  const existing = nodeById(state, id);
  if (existing) return existing;
  const project = event.project && isProject(event.project) ? event.project : "ops";
  const title = clip(event.payload.title) || fallbackTitle;
  if (!id || !title) return null;
  const node: GraphNode = {
    id,
    title,
    project,
    status: isStatus(event.payload.status) ? event.payload.status : "queued",
    summary: clipMultiline(event.payload.summary) || clipMultiline(event.payload.note),
    progress: asProgress(event.payload.progress) ?? 0,
    agentIds: [],
    artifacts: [],
    createdAt: event.ts,
    activeAt: null,
    doneAt: null,
    order: state.nodes.length,
  };
  state.nodes.push(node);
  return node;
}

export function applyEvent(state: BoardState, event: BoardEvent): BoardState {
  const payload = event.payload ?? {};
  const nodeId = event.nodeId || asId(payload.toNodeId) || "";

  if (event.type === "node_created" && nodeId) {
    const node = ensureNode(state, event, nodeId, clip(payload.title) || nodeId);
    if (node) {
      if (payload.title) node.title = clip(payload.title);
      if (payload.summary || payload.note) {
        node.summary = clipMultiline(payload.summary) || clipMultiline(payload.note);
      }
      if (isStatus(payload.status)) node.status = payload.status;
      const progress = asProgress(payload.progress);
      if (progress !== undefined) node.progress = progress;
      if (node.status === "active" && !node.activeAt) node.activeAt = event.ts;
      if (node.status === "done") {
        node.progress = 1;
        node.doneAt = event.ts;
      }
    }
    if (payload.edgeFrom && payload.edgeTo) {
      ensureEdge(state, asId(payload.edgeFrom), asId(payload.edgeTo), clip(payload.edgeLabel, 80));
    } else if (payload.edgeFrom && nodeId) {
      ensureEdge(state, asId(payload.edgeFrom), nodeId, clip(payload.edgeLabel, 80));
    }
  }

  if (event.type === "agent_moved" && event.agentId && AGENT_IDS.has(event.agentId)) {
    const target = nodeId || asId(payload.toNodeId);
    if (target) {
      ensureNode(state, event, target, clip(payload.title) || target);
      dock(state, event.agentId, target);
      const agent = agentById(state, event.agentId);
      if (agent) {
        const node = nodeById(state, target);
        const action = clip(payload.action, 80);
        // A bot that arrives with a task, or lands on a node that is already active, is working.
        if (action || node?.status === "active") {
          agent.working = true;
          agent.action = action || clip(node?.title, 80) || "Working";
          setAgentState(agent, "working", event.ts);
        } else {
          agent.working = false;
          agent.action = "Moving in";
          setAgentState(agent, "idle", event.ts);
        }
      }
    }
  }

  if (event.type === "agent_working" && event.agentId && AGENT_IDS.has(event.agentId)) {
    const target = nodeId || agentById(state, event.agentId)?.nodeId || "";
    if (target) {
      ensureNode(state, event, target, clip(payload.title) || target);
      dock(state, event.agentId, target);
      const node = nodeById(state, target);
      if (node && node.status === "queued") {
        node.status = "active";
        node.activeAt = node.activeAt ?? event.ts;
        if (node.progress < 0.15) node.progress = 0.15;
      }
    }
    const agent = agentById(state, event.agentId);
    if (agent) {
      agent.working = true;
      agent.action = clip(payload.action, 80) || "Working";
      setAgentState(agent, "working", event.ts);
    }
  }

  if (event.type === "agent_waiting" && event.agentId && AGENT_IDS.has(event.agentId)) {
    const target = nodeId || asId(payload.toNodeId) || "";
    if (target) {
      ensureNode(state, event, target, clip(payload.title) || target);
      dock(state, event.agentId, target);
    }
    const agent = agentById(state, event.agentId);
    if (agent) {
      const waitingOn = clip(payload.waitingOn, 120) || clip(payload.note, 120) || "an external trigger";
      const taskLabel = clip(payload.taskLabel, 160) || clip(payload.action, 160) || null;
      setAgentState(agent, "waiting", event.ts);
      agent.working = false;
      agent.waitingOn = waitingOn;
      agent.taskLabel = taskLabel;
      agent.note = payload.waitingOn ? clip(payload.note, 160) || null : null;
      agent.action = taskLabel ? "Waiting on " + waitingOn + " → " + taskLabel : "Waiting on " + waitingOn;
    }
  }

  if (event.type === "handoff") {
    const fromNode = asId(payload.fromNodeId) || event.nodeId || "";
    const toNode = asId(payload.toNodeId) || "";
    const fromAgent = asId(payload.fromAgentId) || event.agentId || "";
    const toAgent = asId(payload.toAgentId) || "";
    if (fromNode && toNode) ensureEdge(state, fromNode, toNode, clip(payload.edgeLabel, 80) || "handoff");
    if (fromNode) {
      const node = nodeById(state, fromNode);
      if (node && node.status !== "done") node.status = "handoff";
    }
    if (toAgent && AGENT_IDS.has(toAgent) && toNode) {
      ensureNode(state, { ...event, project: event.project }, toNode, clip(payload.title) || toNode);
      dock(state, toAgent, toNode);
      const agent = agentById(state, toAgent);
      if (agent) {
        agent.working = true;
        agent.action = clip(payload.action, 80) || "Receiving handoff";
        setAgentState(agent, "working", event.ts);
      }
    }
    if (fromAgent && AGENT_IDS.has(fromAgent)) {
      const agent = agentById(state, fromAgent);
      if (agent) {
        agent.working = false;
        agent.action = clip(payload.note, 80) || "Handed off";
        agent.completed += 1;
        setAgentState(agent, "idle", event.ts);
      }
    }
  }

  if (event.type === "node_status" && nodeId) {
    const node = ensureNode(state, event, nodeId, clip(payload.title) || nodeId);
    if (node && isStatus(payload.status)) {
      node.status = payload.status;
      const progress = asProgress(payload.progress);
      if (payload.status === "active") {
        node.activeAt = node.activeAt ?? event.ts;
        node.progress = progress ?? Math.max(node.progress, 0.2);
      } else if (payload.status === "done") {
        node.progress = 1;
        node.doneAt = event.ts;
        for (const agentId of node.agentIds) {
          const agent = agentById(state, agentId);
          if (agent) {
            agent.working = false;
            agent.completed += 1;
            agent.action = "Complete";
            setAgentState(agent, "done", event.ts);
          }
        }
      } else if (payload.status === "blocked") {
        node.progress = progress ?? node.progress;
        for (const agentId of node.agentIds) {
          const agent = agentById(state, agentId);
          if (agent) {
            agent.working = false;
            setAgentState(agent, "blocked", event.ts);
          }
        }
      } else if (progress !== undefined) {
        node.progress = progress;
      }
      if (payload.note) node.summary = clipMultiline(payload.note) || node.summary;
    }
  }

  if (event.type === "artifact_added" && nodeId) {
    const node = ensureNode(state, event, nodeId, clip(payload.title) || nodeId);
    if (node) {
      node.artifacts.push({
        id: `${event.id}:${node.artifacts.length}`,
        kind: clip(payload.artifactKind, 40) || "note",
        label: clip(payload.artifactLabel, 120) || "Artifact",
        href: safeHref(payload.artifactHref),
        detail: clipMultiline(payload.artifactDetail) || clipMultiline(payload.note),
        eventId: event.id,
      });
    }
  }

  if (payload.edgeFrom && payload.edgeTo && event.type !== "node_created") {
    ensureEdge(state, asId(payload.edgeFrom), asId(payload.edgeTo), clip(payload.edgeLabel, 80));
  }

  return state;
}

export function foldEvents(events: BoardEvent[], throughIndex = events.length - 1): BoardState {
  const state = emptyState();
  const last = Math.min(throughIndex, events.length - 1);
  for (let i = 0; i <= last; i += 1) applyEvent(state, events[i]);
  return state;
}

export function projectStats(state: BoardState): ProjectStat[] {
  return PROJECTS.map((project) => {
    const nodes = state.nodes.filter((node) => node.project === project);
    const done = nodes.filter((node) => node.status === "done").length;
    const active = nodes.filter((node) => node.status === "active" || node.status === "handoff").length;
    const blocked = nodes.filter((node) => node.status === "blocked").length;
    const progress = nodes.length === 0 ? 0 : done / nodes.length;
    const label = project === "ops" ? "Ops" : project === "ballotsight" ? "BallotSight" : "ClaimCheck";
    return { project, label, total: nodes.length, done, active, blocked, progress };
  });
}

export function normalizePayload(raw: EventPayload): EventPayload {
  const metrics: Record<string, string | number> = {};
  if (raw.metrics && typeof raw.metrics === "object") {
    for (const [key, value] of Object.entries(raw.metrics).slice(0, 12)) {
      const safeKey = clip(key, 40);
      if (!safeKey) continue;
      if (typeof value === "number" && Number.isFinite(value)) metrics[safeKey] = value;
      else if (typeof value === "string") metrics[safeKey] = clip(value, 160);
    }
  }
  const agentIds = Array.isArray(raw.agentIds)
    ? raw.agentIds.map((id) => asId(id)).filter((id) => AGENT_IDS.has(id)).slice(0, 5)
    : undefined;
  return {
    title: clip(raw.title) || undefined,
    summary: clipMultiline(raw.summary) || undefined,
    status: isStatus(raw.status) ? raw.status : undefined,
    progress: asProgress(raw.progress),
    action: clip(raw.action, 80) || undefined,
    note: clipMultiline(raw.note) || undefined,
    fromNodeId: asId(raw.fromNodeId) || undefined,
    toNodeId: asId(raw.toNodeId) || undefined,
    fromAgentId: asId(raw.fromAgentId) || undefined,
    toAgentId: asId(raw.toAgentId) || undefined,
    agentIds,
    edgeFrom: asId(raw.edgeFrom) || undefined,
    edgeTo: asId(raw.edgeTo) || undefined,
    edgeLabel: clip(raw.edgeLabel, 80) || undefined,
    artifactKind: clip(raw.artifactKind, 40) || undefined,
    artifactLabel: clip(raw.artifactLabel, 120) || undefined,
    artifactHref: safeHref(raw.artifactHref) ?? undefined,
    artifactDetail: clipMultiline(raw.artifactDetail) || undefined,
    metrics: Object.keys(metrics).length ? metrics : undefined,
    demo: raw.demo === true ? true : undefined,
    waitingOn: clip(raw.waitingOn, 120) || undefined,
    taskLabel: clip(raw.taskLabel, 160) || undefined,
  };
}

export function parseEventType(value: unknown): EventType | null {
  return isType(value) ? value : null;
}

export function parseProject(value: unknown): ProjectId | null {
  return isProject(value) ? value : null;
}

export interface CrewWaitSummary {
  /** True when every bot on the roster is dormant/waiting. */
  allWaiting: boolean;
  waitingCount: number;
  total: number;
  /** Shared blocker when all waiting bots wait on the same thing. */
  waitingOn: string | null;
  /** Shared wait note (e.g. "Gmail watcher armed") when all waiting bots carry the same one. */
  note: string | null;
  /** Earliest wait start among waiting bots. */
  since: string | null;
  /** Banner text, or null when no bot is waiting. Derived purely from reducer state. */
  banner: string | null;
}

function shared(values: (string | null)[]): string | null {
  const set = new Set(values.map((v) => (v ?? "").trim()));
  if (set.size !== 1) return null;
  const only = [...set][0];
  return only || null;
}

/** Summarize dormant/waiting bots for the crew banner. Returns banner null if nobody waits. */
export function crewWaitSummary(state: BoardState): CrewWaitSummary {
  const total = state.agents.length;
  const waiting = state.agents.filter((agent) => agent.state === "waiting");
  const waitingCount = waiting.length;
  const allWaiting = total > 0 && waitingCount === total;
  const waitingOn = waitingCount ? shared(waiting.map((agent) => agent.waitingOn)) : null;
  const note = waitingCount ? shared(waiting.map((agent) => agent.note)) : null;
  const since = waiting
    .map((agent) => agent.stateSince)
    .filter((ts): ts is string => Boolean(ts))
    .sort()[0] ?? null;
  let banner: string | null = null;
  if (waitingCount > 0) {
    const subject = allWaiting ? "Crew dormant" : waitingCount + " of " + total + " bots dormant";
    const blocker = waitingOn ? "waiting on " + waitingOn : "waiting on external triggers";
    banner = subject + " — " + blocker + (note ? " (" + note + ")" : "");
  }
  return { allWaiting, waitingCount, total, waitingOn, note, since, banner };
}

/** Compact duration for wait timers: "45s", "2m 05s", "1h 04m", "2d 3h". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return days + "d " + hours + "h";
  if (hours > 0) return hours + "h " + String(mins).padStart(2, "0") + "m";
  if (mins > 0) return mins + "m " + String(secs).padStart(2, "0") + "s";
  return secs + "s";
}
