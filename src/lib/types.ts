export type ProjectId = "ops" | "ballotsight" | "claimcheck";
export type NodeStatus = "queued" | "active" | "handoff" | "done" | "blocked" | "waiting";
/** Derived per-bot state. waiting is shown as "Dormant · Waiting". */
export type AgentState = "idle" | "working" | "waiting" | "blocked" | "done";
export type EventType =
  | "node_created"
  | "agent_moved"
  | "agent_working"
  | "handoff"
  | "node_status"
  | "artifact_added"
  | "milestone"
  | "agent_waiting";

export const PROJECTS: ProjectId[] = ["ops", "ballotsight", "claimcheck"];
export const STATUSES: NodeStatus[] = ["queued", "active", "handoff", "done", "blocked", "waiting"];
export const EVENT_TYPES: EventType[] = [
  "node_created",
  "agent_moved",
  "agent_working",
  "handoff",
  "node_status",
  "artifact_added",
  "milestone",
  "agent_waiting",
];

export interface AgentDef {
  id: string;
  name: string;
  role: string;
  title: string;
  color: string;
}

export interface Artifact {
  id: string;
  kind: string;
  label: string;
  href: string | null;
  detail: string;
  eventId: number;
}

export interface GraphNode {
  id: string;
  title: string;
  project: ProjectId;
  status: NodeStatus;
  summary: string;
  progress: number;
  agentIds: string[];
  artifacts: Artifact[];
  createdAt: string;
  activeAt: string | null;
  doneAt: string | null;
  order: number;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  label: string;
}

export interface AgentLive {
  id: string;
  nodeId: string | null;
  action: string;
  working: boolean;
  completed: number;
  /** idle | working | waiting (dormant) | blocked | done. Derived from the event log. */
  state: AgentState;
  /** What a dormant bot is waiting on, e.g. "Nebius API key". Null unless state is waiting. */
  waitingOn: string | null;
  /** What the bot will do once the wait ends. */
  taskLabel: string | null;
  /** Optional context for the wait, e.g. "Gmail watcher armed". */
  note: string | null;
  /** ISO timestamp of the event that put the bot into its current state. */
  stateSince: string | null;
}

export interface EventPayload {
  title?: string;
  summary?: string;
  status?: NodeStatus;
  progress?: number;
  action?: string;
  note?: string;
  fromNodeId?: string;
  toNodeId?: string;
  fromAgentId?: string;
  toAgentId?: string;
  agentIds?: string[];
  edgeFrom?: string;
  edgeTo?: string;
  edgeLabel?: string;
  artifactKind?: string;
  artifactLabel?: string;
  artifactHref?: string;
  artifactDetail?: string;
  metrics?: Record<string, string | number>;
  demo?: boolean;
  waitingOn?: string;
  taskLabel?: string;
}

export interface BoardEvent {
  id: number;
  ts: string;
  type: EventType;
  project: ProjectId | null;
  nodeId: string | null;
  agentId: string | null;
  payload: EventPayload;
}

export interface BoardState {
  nodes: GraphNode[];
  edges: GraphEdge[];
  agents: AgentLive[];
}

export interface ProjectStat {
  project: ProjectId;
  label: string;
  total: number;
  done: number;
  active: number;
  blocked: number;
  progress: number;
}

export interface IngestInput {
  type?: unknown;
  ts?: unknown;
  project?: unknown;
  nodeId?: unknown;
  agentId?: unknown;
  title?: unknown;
  summary?: unknown;
  status?: unknown;
  progress?: unknown;
  action?: unknown;
  note?: unknown;
  fromNodeId?: unknown;
  toNodeId?: unknown;
  fromAgentId?: unknown;
  toAgentId?: unknown;
  agentIds?: unknown;
  edgeFrom?: unknown;
  edgeTo?: unknown;
  edgeLabel?: unknown;
  artifactKind?: unknown;
  artifactLabel?: unknown;
  artifactHref?: unknown;
  artifactDetail?: unknown;
  metrics?: unknown;
  demo?: unknown;
  waitingOn?: unknown;
  taskLabel?: unknown;
  payload?: unknown;
  node?: unknown;
  edge?: unknown;
  artifact?: unknown;
}
