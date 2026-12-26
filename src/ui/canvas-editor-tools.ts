import type { Tool } from "./canvas-editor-model.ts";

export const tools = {
  select: ["V", "Select"],
  hand: ["H", "Pan"],
  rect: ["R", "Rectangle"],
  ellipse: ["O", "Ellipse"],
  diamond: ["D", "Decision"],
  database: ["B", "Database"],
  frame: ["F", "Frame"],
  arrow: ["A", "Connector"],
  text: ["T", "Text"],
  note: ["N", "Sticky note"],
  pen: ["P", "Pen"],
  eraser: ["E", "Eraser"],
  crop: ["C", "Capture area"],
} as const satisfies Record<Tool, readonly [string, string]>;
