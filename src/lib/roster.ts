import type { AgentDef } from "./types";

export const DEADLINE_ISO = "2027-03-11T20:00:00.000Z";
export const DEADLINE_LABEL = "Mar 11, 2027 · 2:00 PM CST";

export const AGENTS: AgentDef[] = [
  {
    id: "atlas",
    name: "Atlas",
    role: "architect",
    title: "Ops, Accounts, Repos & Specs",
    color: "#5ec8ff",
  },
  {
    id: "vega",
    name: "Vega",
    role: "ballotsight",
    title: "BallotSight Core Builder",
    color: "#b69cff",
  },
  {
    id: "forge",
    name: "Forge",
    role: "claimcheck",
    title: "ClaimCheck Core Builder",
    color: "#ff9a4a",
  },
  {
    id: "pulse",
    name: "Pulse",
    role: "data-bench",
    title: "Synthetic Data, Video & Benchmarks",
    color: "#3ee0a0",
  },
  {
    id: "aegis",
    name: "Aegis",
    role: "qa-media",
    title: "QA, Hardening, Landing Pages & Demo Videos",
    color: "#ff7eb6",
  },
];

export const AGENT_IDS = new Set(AGENTS.map((agent) => agent.id));

export const PROJECT_LABEL: Record<string, string> = {
  ops: "Ops & Accounts",
  ballotsight: "BallotSight",
  claimcheck: "ClaimCheck",
};
