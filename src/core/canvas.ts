import { z } from "zod";

const coordinate = z.number().min(-1e6).max(1e6);
const dimension = z.number().min(1).max(100000);
const point = z.strictObject({ x: coordinate, y: coordinate });
const box = point.extend({ w: dimension, h: dimension });
const offset = z.number().min(-3e6).max(3e6);
const span = z.number().positive().max(6e6);
export const canvasRegion = z.strictObject({ x: offset, y: offset, w: span, h: span });
export const canvasIdPattern = /^[a-zA-Z0-9_-]{1,80}$/;
export const canvasId = z.string().regex(canvasIdPattern, "Use 1–80 letters, digits, underscores or hyphens.");
const color = z.enum(["gray", "blue", "teal", "green", "yellow", "orange", "red", "pink", "purple"]);
const style = {
  id: canvasId,
  color: color.optional(),
  text: z.string().max(8000).optional(),
  fontSize: z.number().min(8).max(128).optional(),
  bold: z.boolean().optional(),
  dashed: z.boolean().optional(),
};
const shape = box.extend({
  ...style,
  type: z.enum(["rect", "ellipse", "diamond", "note", "text", "frame", "database"]),
  align: z.enum(["left", "center", "right"]).optional(),
  fill: z.enum(["solid", "soft", "none"]).optional(),
});
const endpoint = z.union([canvasId, point]);
const connector = z.strictObject({
  ...style,
  type: z.literal("arrow"),
  from: endpoint,
  to: endpoint,
  route: z.enum(["straight", "elbow", "curve"]).optional(),
  head: z.enum(["end", "both", "none"]).optional(),
});
const stroke = z.strictObject({
  ...style,
  type: z.literal("pen"),
  points: z.array(point).min(1).max(100000),
  width: z.number().min(1).max(64).optional(),
});
const item = z.discriminatedUnion("type", [shape, connector, stroke]);
const title = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((v) => v.isWellFormed() && !v.includes("\0"), "Invalid title");
const diagram = z.strictObject({ title, items: z.array(item).max(3000) });
export type Point = z.infer<typeof point>;
export type Box = z.infer<typeof box>;
export type Color = z.infer<typeof color>;
export type ShapeKind = Shape["type"];
export type Shape = z.infer<typeof shape>;
export type Endpoint = z.infer<typeof endpoint>;
export type Connector = z.infer<typeof connector>;
export type Stroke = z.infer<typeof stroke>;
export type Item = z.infer<typeof item>;
export type Diagram = z.infer<typeof diagram>;
export type CanvasRef = { id: string; revision: number; box: Box; ids?: string[] };
export type CanvasSummary = {
  id: string;
  revision: number;
  title: string;
  updatedAt: string;
  author: string;
  archived: boolean;
};
export type CanvasSnapshot = CanvasSummary & { document: Diagram };
export type CanvasSave =
  | { applied: true; snapshot: CanvasSnapshot }
  | { applied: false; error: string; current: CanvasSnapshot | null };

function validLabel(text: string) {
  if (!text.isWellFormed()) return false;
  for (const c of text) if ((c < " " && !"\n\t\r".includes(c)) || c === "\ufffe" || c === "\uffff") return false;
  return true;
}
function validateBindings(items: Item[]) {
  let characters = 0;
  const ids = new Set<string>();
  const shapes = new Set<string>();

  for (const it of items) {
    if (ids.has(it.id)) throw new Error(`Duplicate item id: ${it.id}`);
    ids.add(it.id);
    if (it.text) {
      if (!validLabel(it.text)) throw new Error(`Invalid Unicode or control character in label ${it.id}.`);
      characters += it.text.length;
    }
    if (it.type !== "pen" && it.type !== "arrow") shapes.add(it.id);
  }

  if (characters > 100000) throw new Error("A canvas can contain at most 100,000 label characters.");
  checkArrows(items, shapes);
}
function checkArrows(items: Item[], shapes: Set<string>) {
  for (const it of items) {
    if (it.type !== "arrow") continue;
    if (it.from === it.to) throw new Error(`Arrow ${it.id} must connect two different shapes.`);
    for (const end of [it.from, it.to])
      if (typeof end === "string" && !shapes.has(end)) throw new Error(`Arrow ${it.id}: no shape with id ${end}.`);
  }
}

// Bound the number of errors Zod might otherwise accumulate from one tiny but malformed array.
function checkLengths(value: unknown) {
  if (!value || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items)) return;
  if (value.items.length > 3000) throw new Error("A canvas can contain at most 3,000 items.");
  let samples = 0;
  for (const it of value.items) {
    if (!Array.isArray(it?.points)) continue;
    samples += it.points.length;
    if (samples > 100000) throw new Error("A canvas can contain at most 100,000 pen points.");
  }
}
export function parseDiagram(value: unknown): Diagram {
  checkLengths(value);
  if (new TextEncoder().encode(JSON.stringify(value)).length > 8 * 1024 * 1024)
    throw new Error("Canvas exceeds 8 MiB.");
  const result = diagram.safeParse(value);
  if (!result.success)
    throw new Error(
      result.error.issues
        .slice(0, 5)
        .map((e) => `${e.path.join(".") || "canvas"}: ${e.message}`)
        .join("; ")
        .slice(0, 1000),
    );
  validateBindings(result.data.items);
  return result.data;
}
