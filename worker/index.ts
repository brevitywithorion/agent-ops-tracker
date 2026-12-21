import { AGENTS, DEADLINE_ISO, DEADLINE_LABEL, PROJECT_LABEL } from "../src/lib/roster";
import { clipError, normalizeIngest, readJsonBody } from "../src/lib/ingest";
import { PROJECTS } from "../src/lib/types";
import type { IngestInput } from "../src/lib/types";
import type { NormalizedEvent } from "../src/lib/ingest";
import { appendEvents, clearDemoEvents, latestEventId, listEvents, readBoard, type Env } from "./store";

export type { Env };

const NO_STORE = { "cache-control": "no-store" };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: NO_STORE });
}

function unauthorized(): Response {
  return json({ error: "unauthorized", hint: "Send Authorization: Bearer <INGEST_API_KEY>" }, 401);
}

function bearer(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() ?? "";
}

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

/** Constant-time comparison of SHA-256 digests; writes are refused when no key is configured. */
async function ingestAuthorized(request: Request, env: Env): Promise<boolean> {
  const expected = env.INGEST_API_KEY?.trim() ?? "";
  const provided = bearer(request);
  if (expected === "" || provided === "") return false;
  const [a, b] = await Promise.all([digest(provided), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function errorResponse(error: unknown): Response {
  const message = clipError(error);
  const status = message === "body too large" || message.includes("JSON") ? 400 : 500;
  return json({ error: message }, status);
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (path === "/healthz" || path === "/api/healthz") {
    if (method !== "GET" && method !== "HEAD") return json({ error: "method not allowed" }, 405);
    return json({ ok: true });
  }

  if (path === "/api/state" && method === "GET") {
    try {
      const board = await readBoard(env.DB);
      return json({
        lanes: PROJECTS.map((project) => ({
          id: project,
          label: PROJECT_LABEL[project] ?? project,
          ...(board.stats.find((stat) => stat.project === project) ?? {}),
        })),
        agents: AGENTS.map((agent) => ({
          ...agent,
          ...(board.state.agents.find((live) => live.id === agent.id) ?? {}),
        })),
        nodes: board.state.nodes,
        edges: board.state.edges,
        stats: board.stats,
        events: board.events,
        summary: {
          eventCount: board.eventCount,
          latestEventId: board.latestId,
          deadline: DEADLINE_ISO,
          deadlineLabel: DEADLINE_LABEL,
        },
      });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "state unavailable" }, 500);
    }
  }

  if (path === "/api/events" && method === "GET") {
    try {
      const afterRaw = url.searchParams.get("after");
      const after = afterRaw && /^\d+$/.test(afterRaw) ? Number(afterRaw) : 0;
      const events = await listEvents(env.DB, after);
      const latestId = events.at(-1)?.id ?? (await latestEventId(env.DB));
      return json({ events, latestId, count: events.length });
    } catch (error) {
      return errorResponse(error);
    }
  }

  if (path === "/api/events" && method === "POST") {
    if (!(await ingestAuthorized(request, env))) return unauthorized();
    try {
      const body = readJsonBody(await request.text());
      const parsed = normalizeIngest((body ?? {}) as IngestInput);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const [event] = await appendEvents(env.DB, [parsed.event]);
      return json({ event }, 201);
    } catch (error) {
      return errorResponse(error);
    }
  }

  if (path === "/api/events/batch" && method === "POST") {
    if (!(await ingestAuthorized(request, env))) return unauthorized();
    try {
      const body = readJsonBody(await request.text());
      const list = Array.isArray(body)
        ? body
        : body && typeof body === "object" && Array.isArray((body as { events?: unknown }).events)
          ? (body as { events: unknown[] }).events
          : null;
      if (!list) return json({ error: "batch body must be an array or { events: [...] }" }, 400);
      if (list.length === 0 || list.length > 40) return json({ error: "batch must contain 1 to 40 events" }, 400);
      const normalized: NormalizedEvent[] = [];
      for (const [index, item] of list.entries()) {
        const parsed = normalizeIngest((item ?? {}) as IngestInput);
        if (!parsed.ok) return json({ error: parsed.error, index }, 400);
        normalized.push(parsed.event);
      }
      const events = await appendEvents(env.DB, normalized);
      return json({ events }, 201);
    } catch (error) {
      return errorResponse(error);
    }
  }

  if (path === "/api/simulate" && method === "POST") {
    // Dev toggle in the UI. The original host gated this on a signed-in viewer; here it needs the ingest key.
    if (!(await ingestAuthorized(request, env))) {
      return json({ error: "sign in required" }, 401);
    }
    try {
      const body = (await request.json().catch(() => ({}))) as { kind?: string };
      if (body.kind === "clear") {
        const removed = await clearDemoEvents(env.DB);
        return json({ removed });
      }
      const board = await readBoard(env.DB);
      const stamp = Date.now().toString(36);
      const events: NormalizedEvent[] = [];
      if (body.kind === "spawn") {
        const id = `demo-${stamp}`;
        events.push({
          ts: null,
          type: "node_created",
          project: "ballotsight",
          nodeId: id,
          agentId: null,
          payload: {
            title: "Demo spawn",
            summary: "Temporary node from the dev toggle. Clear demo events to remove it.",
            status: "queued",
            edgeFrom: "bs-3",
            edgeTo: id,
            edgeLabel: "demo",
            demo: true,
          },
        });
        events.push({
          ts: null,
          type: "agent_moved",
          project: "ballotsight",
          nodeId: id,
          agentId: "vega",
          payload: { action: "Checking the new node", demo: true },
        });
      } else {
        const from = board.state.agents.find((agent) => agent.id === "vega")?.nodeId ?? "bs-1";
        events.push({
          ts: null,
          type: "node_status",
          project: "ballotsight",
          nodeId: from,
          agentId: "vega",
          payload: { status: "handoff", demo: true },
        });
        events.push({
          ts: null,
          type: "handoff",
          project: "ballotsight",
          nodeId: from,
          agentId: "vega",
          payload: {
            fromNodeId: from,
            toNodeId: "bs-3",
            fromAgentId: "vega",
            toAgentId: "pulse",
            action: "Wiring Nemotron 3.5 VL",
            note: "Demo handoff",
            edgeLabel: "demo handoff",
            demo: true,
          },
        });
        events.push({
          ts: null,
          type: "agent_working",
          project: "ballotsight",
          nodeId: "bs-3",
          agentId: "pulse",
          payload: { action: "Running 42 tests", demo: true },
        });
      }
      const inserted = await appendEvents(env.DB, events);
      return json({ events: inserted }, 201);
    } catch (error) {
      return json({ error: clipError(error) }, 500);
    }
  }

  if (path === "/api/events" || path === "/api/events/batch" || path === "/api/state" || path === "/api/simulate") {
    return json({ error: "method not allowed" }, 405);
  }
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/healthz" || url.pathname.startsWith("/api/")) {
      return handleApi(request, env, url);
    }
    // Everything else: the static Next.js export (SPA-style fallback to index.html / 404.html).
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
