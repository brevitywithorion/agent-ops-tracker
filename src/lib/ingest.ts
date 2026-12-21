import { AGENT_IDS } from "./roster";
import { asId, clip } from "./safe";
import { normalizePayload, parseEventType, parseProject } from "./reduce";
import type { EventPayload, EventType, IngestInput, ProjectId } from "./types";

export interface NormalizedEvent {
  ts: string | null;
  type: EventType;
  project: ProjectId | null;
  nodeId: string | null;
  agentId: string | null;
  payload: EventPayload;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function parseTs(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function normalizeIngest(input: IngestInput): { ok: true; event: NormalizedEvent } | { ok: false; error: string } {
  const nested = asRecord(input.payload);
  const node = asRecord(input.node);
  const edge = asRecord(input.edge);
  const artifact = asRecord(input.artifact);
  const merged: Record<string, unknown> = { ...nested, ...input, ...node };

  const type = parseEventType(merged.type);
  if (!type) return { ok: false, error: "type must be one of node_created, agent_moved, agent_working, agent_waiting, handoff, node_status, artifact_added, milestone" };

  const project = parseProject(merged.project) ?? parseProject(node.project);
  const nodeId = asId(merged.nodeId) || asId(merged.id) || asId(node.id) || null;
  const agentIdRaw = asId(merged.agentId) || asId(merged.fromAgentId);
  const agentId = agentIdRaw && AGENT_IDS.has(agentIdRaw) ? agentIdRaw : null;

  const payload = normalizePayload({
    title: (merged.title as string) ?? (node.title as string),
    summary: (merged.summary as string) ?? (node.summary as string),
    status: (merged.status as EventPayload["status"]) ?? (node.status as EventPayload["status"]),
    progress: typeof merged.progress === "number" ? merged.progress : undefined,
    action: merged.action as string,
    note: merged.note as string,
    fromNodeId: (merged.fromNodeId as string) ?? (edge.from as string),
    toNodeId: (merged.toNodeId as string) ?? (edge.to as string) ?? (merged.nodeId as string),
    fromAgentId: merged.fromAgentId as string,
    toAgentId: merged.toAgentId as string,
    agentIds: merged.agentIds as string[],
    edgeFrom: (merged.edgeFrom as string) ?? (edge.from as string),
    edgeTo: (merged.edgeTo as string) ?? (edge.to as string),
    edgeLabel: (merged.edgeLabel as string) ?? (edge.label as string),
    artifactKind: (merged.artifactKind as string) ?? (artifact.kind as string),
    artifactLabel: (merged.artifactLabel as string) ?? (artifact.label as string),
    artifactHref: (merged.artifactHref as string) ?? (artifact.href as string),
    artifactDetail: (merged.artifactDetail as string) ?? (artifact.detail as string),
    metrics: (merged.metrics as EventPayload["metrics"]) ?? undefined,
    demo: merged.demo === true,
    waitingOn: merged.waitingOn as string,
    taskLabel: merged.taskLabel as string,
  });

  if (type === "node_created" && !nodeId) return { ok: false, error: "node_created needs nodeId" };
  if (type === "node_created" && !payload.title) return { ok: false, error: "node_created needs title" };
  if ((type === "agent_moved" || type === "agent_working" || type === "agent_waiting") && !agentId) {
    return { ok: false, error: `${type} needs a known agentId` };
  }
  if (type === "agent_waiting" && !payload.waitingOn && !payload.note) {
    return { ok: false, error: "agent_waiting needs waitingOn (what the bot is waiting on)" };
  }
  if (type === "agent_moved" && !nodeId && !payload.toNodeId) {
    return { ok: false, error: "agent_moved needs nodeId" };
  }
  if (type === "handoff" && (!payload.fromNodeId || !payload.toNodeId)) {
    return { ok: false, error: "handoff needs fromNodeId and toNodeId" };
  }
  if (type === "node_status" && !nodeId) return { ok: false, error: "node_status needs nodeId" };
  if (type === "node_status" && !payload.status) return { ok: false, error: "node_status needs status" };
  if (type === "artifact_added" && !nodeId) return { ok: false, error: "artifact_added needs nodeId" };
  if (type === "artifact_added" && !payload.artifactLabel) {
    return { ok: false, error: "artifact_added needs artifactLabel" };
  }
  if (type === "milestone" && !payload.title && !payload.note) {
    return { ok: false, error: "milestone needs title or note" };
  }

  if (payload.fromAgentId && !AGENT_IDS.has(payload.fromAgentId)) {
    return { ok: false, error: "unknown fromAgentId" };
  }
  if (payload.toAgentId && !AGENT_IDS.has(payload.toAgentId)) {
    return { ok: false, error: "unknown toAgentId" };
  }

  return {
    ok: true,
    event: {
      ts: parseTs(merged.ts),
      type,
      project,
      nodeId: nodeId || payload.toNodeId || null,
      agentId,
      payload,
    },
  };
}

export function readJsonBody(text: string): unknown {
  if (text.length > 64_000) throw new Error("body too large");
  return JSON.parse(text) as unknown;
}

export function clipError(error: unknown): string {
  if (error instanceof Error) return clip(error.message, 180) || "request failed";
  return "request failed";
}
