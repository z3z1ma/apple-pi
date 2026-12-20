import type { Collaborator } from "../../core/collaboration.ts";
import type { NucleusAnchor, Viewer } from "../../core/presence.ts";
import type { Body, Point } from "./orbital.ts";
import type { Lens, Scene } from "./model.ts";

// Only the live primary stage registers. The presence loop samples the latest
// pose on its own clock, and can request a repaint even when motion is paused.
type Stage = { read: () => NucleusAnchor | null; schedule: () => void };
let active: Stage | undefined;
type StageViewer = Viewer & { anchor: NucleusAnchor; color?: string };
let orbitPeers: StageViewer[] = [];
export function orbitPointer(center: string) {
  const at = nucleusPointer();
  if (document.hidden || !at || at.lens !== "orbit" || at.center !== center) return { id: center, pointer: null };
  return { id: at.id, pointer: at.pointer };
}
export function showOrbitPeers(center: string, peers: Collaborator[]) {
  orbitPeers = peers.flatMap(({ key, name, color, orbit }): StageViewer[] =>
    orbit
      ? [{ key, name, color, person: "network", anchor: { kind: "nucleus", lens: "orbit", center, ...orbit } }]
      : [],
  );
  active?.schedule();
}
let viewers: StageViewer[] = [];
export const nucleusPointer = () => active?.read() ?? null;
export function showNucleusPointers(others: Viewer[]) {
  if (!active) return;
  const next = others.filter((peer): peer is StageViewer => peer.anchor?.kind === "nucleus");
  if (!next.length && !viewers.length) return;
  viewers = next;
  active.schedule();
}
export function registerStage(stage: Stage) {
  active = stage;
  return () => {
    active = undefined;
    viewers = [];
    orbitPeers = [];
  };
}

type View = { scene: Scene; lens: Lens; selected: string | null; live?: boolean };
type Size = { width: number; height: number };
function location(point: Point | null, agent: string | undefined, size: Size) {
  if (agent) return { agent };
  if (!point || !size.width || !size.height) return null;
  const x = point.x / size.width;
  const y = point.y / size.height;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
export function anchor(view: View, point: Point | null, hover: string | null, size: Size): NucleusAnchor {
  const { scene, selected, lens } = view;
  const center = scene.focus.id;
  const id = scene.all.find((agent) => !agent.network && agent.name === selected)?.id ?? center;
  const hovered = scene.agents.find((agent) => agent.name === hover);
  return { kind: "nucleus", center, id, lens, pointer: hovered?.network ? null : location(point, hovered?.id, size) };
}

// The same agent moves independently in every window. Snap a hover to its
// local body; free-space coordinates only make sense with a matching camera.
function project(peer: NucleusAnchor, view: View, bodies: Map<string, Body>, size: Size) {
  const p = peer.pointer;
  if (!p) return;
  if ("agent" in p) return bodies.get(p.agent);
  if (peer.center !== view.scene.focus.id || peer.lens !== view.lens) return;
  return { x: p.x * size.width, y: p.y * size.height };
}

type Pen = CanvasRenderingContext2D;
const colors = ["#385acb", "#9f347b", "#15706c", "#8350b1", "#9d441a"];
function cursor(ctx: Pen, p: Point, color: string) {
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(p.x + 4, p.y + 16);
  ctx.lineTo(p.x + 8, p.y + 9);
  ctx.lineTo(p.x + 16, p.y + 6);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "white";
  ctx.lineWidth = 1.4;
  ctx.stroke();
}
function label(ctx: Pen, text: string, p: Point, size: Size, color: string) {
  const width = Math.min(138, ctx.measureText(text).width + 14);
  const x = Math.max(1, Math.min(p.x, size.width - width - 1));
  const y = Math.max(1, Math.min(p.y, size.height - 21));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, width, 20, 6);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.fillText(text, x + 7, y + 10, width - 14);
}
function focusBadge(ctx: Pen, rows: Map<string, number>, body: Body, who: string, size: Size, color: string) {
  const row = rows.get(body.agent.id) ?? 0;
  rows.set(body.agent.id, row + 1);
  const point = { x: body.x + body.radius * 0.55, y: body.y - body.radius - 20 - row * 21 };
  label(ctx, `◎ ${who}`, point, size, color);
}
function stagePeers(view: View) {
  if (!view.live) return [];
  if (view.lens !== "orbit" || !orbitPeers.length) return viewers;
  return [...viewers, ...orbitPeers.filter((peer) => peer.anchor.center === view.scene.focus.id)];
}
export function drawPointers(ctx: Pen, view: View, poses: Map<string, Body>, size: Size) {
  const peers = stagePeers(view);
  if (!peers.length) return;
  const bodies = new Map<string, Body>();
  for (const body of poses.values()) if (body.alpha > 0.3) bodies.set(body.agent.id, body);
  const rows = new Map<string, number>();
  ctx.save();
  ctx.font = '600 11px "Geist Variable",system-ui,sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const { key, name, person, color: ink, anchor: peer } of peers) {
    const who = person === "solo" ? `${name} · ${key.slice(0, 4)}` : name;
    const color = ink ?? colors[parseInt(key.slice(0, 4), 16) % colors.length]!;
    const body = bodies.get(peer.id);
    if (body) focusBadge(ctx, rows, body, who, size, color);
    const point = project(peer, view, bodies, size);
    if (point) {
      cursor(ctx, point, color);
      label(ctx, who, { x: point.x + 11, y: point.y + 13 }, size, color);
    }
  }
  ctx.restore();
}
