import type { GraphNode, ProjectId } from "./types";

export const NODE_W = 248;
export const NODE_H = 138;

const LANES: ProjectId[] = ["ops", "ballotsight", "claimcheck"];
/** Vertical gap between node rows; leaves room for stacked dormant-bot pills under a node. */
export const ROW_GAP = 64;

export interface Point {
  x: number;
  y: number;
}

export function layoutNodes(nodes: GraphNode[]): {
  positions: Map<string, Point>;
  width: number;
  height: number;
  lanes: { project: ProjectId; y: number; height: number }[];
} {
  const positions = new Map<string, Point>();
  let width = 1080;
  let cursorY = 28;
  const lanes = LANES.map((project) => {
    const group = nodes.filter((node) => node.project === project).sort((a, b) => a.order - b.order);
    const rows = Math.max(1, Math.ceil(Math.max(group.length, 1) / 4));
    const y = cursorY;
    const laneHeight = Math.max(280, rows * (NODE_H + ROW_GAP) + 78);
    group.forEach((node, index) => {
      const col = index % 4;
      const row = Math.floor(index / 4);
      const x = 46 + col * (NODE_W + 42);
      const ny = y + 72 + row * (NODE_H + ROW_GAP);
      positions.set(node.id, { x, y: ny });
      width = Math.max(width, x + NODE_W + 70);
    });
    cursorY = y + laneHeight + 18;
    return { project, y, height: laneHeight };
  });
  return { positions, width, height: cursorY + 24, lanes };
}

export function edgePath(from: Point, to: Point): string {
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_H / 2;
  const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
  if (to.x >= from.x) {
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }
  const yMid = (from.y + to.y) / 2 + NODE_H;
  return `M ${from.x + NODE_W / 2} ${from.y + NODE_H} C ${from.x + NODE_W / 2} ${yMid}, ${to.x + NODE_W / 2} ${yMid}, ${to.x + NODE_W / 2} ${to.y}`;
}
