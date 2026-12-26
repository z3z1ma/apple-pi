import type { Color, Connector, Diagram, Shape, ShapeKind } from "../core/canvas.ts";

function node(
  id: string,
  type: ShapeKind,
  text: string,
  color: Color,
  x: number,
  y: number,
  w: number,
  h: number,
  extras: Partial<Shape> = {},
): Shape {
  return { id, type, text, color, x, y, w, h, ...extras };
}
function wire(from: string, to: string, text = "", route: Connector["route"] = "straight"): Connector {
  return { id: `${from}-${to}`, type: "arrow", from, to, text, route };
}
const architecture: Diagram = {
  title: "Service architecture",
  items: [
    node("services", "frame", "Application", "blue", 210, 0, 470, 356, { bold: true, dashed: true }),
    node("client", "ellipse", "Client", "gray", 0, 137, 132, 82),
    node("gateway", "rect", "API gateway", "blue", 248, 137, 142, 82, { fill: "solid", bold: true }),
    node("read", "rect", "Read service", "teal", 492, 54, 148, 82),
    node("write", "rect", "Write service", "teal", 492, 220, 148, 82),
    node("cache", "database", "Cache", "purple", 758, 40, 128, 110),
    node("store", "database", "Primary", "purple", 758, 206, 128, 110),
    wire("client", "gateway", "HTTPS"),
    wire("gateway", "read", "", "curve"),
    wire("gateway", "write", "", "curve"),
    wire("read", "cache", "lookup"),
    wire("write", "store", "commit"),
    { ...wire("store", "cache", "sync"), dashed: true, color: "purple" },
  ],
};
const flow: Diagram = {
  title: "Decision flow",
  items: [
    node("submit", "ellipse", "Submit", "blue", 0, 132, 138, 76),
    node("review", "diamond", "Ready?", "orange", 215, 92, 184, 156, { bold: true }),
    node("publish", "rect", "Publish", "green", 508, 30, 148, 76, { fill: "solid" }),
    node("revise", "rect", "Request edits", "pink", 508, 234, 148, 76),
    wire("submit", "review"),
    wire("review", "publish", "Yes", "elbow"),
    wire("review", "revise", "No", "elbow"),
  ],
};
const notes: Diagram = {
  title: "Team retrospective",
  items: ["Keep", "Change", "Try next"].flatMap((title, i) => {
    const x = i * 232;
    const color = (["teal", "orange", "purple"] as const)[i]!;
    return [
      node(`title${i}`, "text", title, color, x, 0, 200, 38, { bold: true, fontSize: 24 }),
      node(
        `note${i}`,
        "note",
        ["Pair reviews", "Shorter planning sessions", "A weekly demo"][i]!,
        color,
        x,
        58,
        200,
        122,
        { fontSize: 19 },
      ),
      node(`more${i}`, "note", "", color, x, 200, 200, 122),
    ];
  }),
};
export const starters: Diagram[] = [{ title: "Untitled canvas", items: [] }, architecture, flow, notes];
