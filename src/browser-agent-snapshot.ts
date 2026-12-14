import { createHash } from "node:crypto";
import type { ChromePage } from "./browser-chrome.ts";

// Ref IDs identify a DOM node, never a position in a list. Scope them to one
// document so a mistaken tab or navigation can't silently retarget a click.
export async function documentIdentity(page: ChromePage) {
  const {
    frameTree: { frame },
  } = await page.send("Page.getFrameTree");
  const suffix = createHash("sha256").update(`${frame.id}:${frame.loaderId}`).digest("hex").slice(0, 8);
  return { frameId: frame.id as string, suffix };
}

type AXNode = {
  nodeId: string;
  ignored: boolean;
  backendDOMNodeId?: number;
  childIds?: string[];
  role?: { value: string };
  name?: { value: string };
  properties?: { name: string; value: { value: unknown } }[];
};
const controls = new Set(
  "button checkbox combobox link listbox menuitem menuitemcheckbox menuitemradio option radio scrollbar searchbox slider spinbutton switch tab textbox treeitem DisclosureTriangle".split(
    " ",
  ),
);
const flags = new Set("checked disabled expanded focused level pressed readonly required selected invalid".split(" "));

const defaultOff = new Set(["disabled", "focused", "readonly", "required", "invalid"]);
function include(role: string, name: string, props: NonNullable<AXNode["properties"]>, interactive: boolean) {
  if (["InlineTextBox", "LineBreak"].includes(role)) return false;
  if (
    controls.has(role) ||
    props.some((p) => p.name === "focusable" && p.value.value === true && role !== "RootWebArea")
  )
    return true;
  if (interactive) return false;
  return !!name || !["generic", "none", "paragraph", "group"].includes(role);
}
function reference(node: AXNode, suffix: string, role: string) {
  const id = node.backendDOMNodeId;
  return id && role !== "StaticText" && role !== "RootWebArea" ? `@${id}-${suffix} ` : "";
}
function describe(node: AXNode, suffix: string, interactive: boolean) {
  if (node.ignored) return;
  const role = node.role?.value ?? "",
    name = node.name?.value ?? "",
    props = node.properties ?? [];
  if (!include(role, name, props, interactive)) return;
  const ref = reference(node, suffix, role);
  // Never echo AX values: password fields, passcodes and other edits are often sensitive.
  const state = props
    .filter((p) => flags.has(p.name) && !(defaultOff.has(p.name) && String(p.value.value) === "false"))
    .map((p) => `${p.name}=${p.value.value}`);
  return `${ref}${role} ${JSON.stringify(name.length > 512 ? name.slice(0, 512) + "…" : name)} ${state.join(" ")}`.trimEnd();
}

export function offset(value: unknown) {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("Expected a nonnegative integer offset.");
  return value;
}

function children(node: AXNode, byId: Map<string, AXNode>) {
  // Blink also exposes input values as descendant text. Skip those, along
  // with static text already included in the parent accessible name.
  if (["textbox", "searchbox"].includes(node.role?.value ?? "")) return [];
  return (node.childIds ?? [])
    .toReversed()
    .map((id) => byId.get(id))
    .filter(
      (child): child is AXNode =>
        !!child && !(child.role?.value === "StaticText" && !node.ignored && child.name?.value === node.name?.value),
    );
}
function* traverse(nodes: AXNode[], suffix: string, interactive: boolean) {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const queue = nodes.length ? [{ node: nodes[0]!, depth: 0 }] : [];
  while (queue.length) {
    const { node, depth } = queue.pop()!;
    const content = describe(node, suffix, interactive);
    if (content) yield "  ".repeat(Math.min(depth, 12)) + content;
    for (const child of children(node, byId)) {
      queue.push({ node: child, depth: content && !interactive ? depth + 1 : depth });
    }
  }
}

export async function snapshot(page: ChromePage, interactive: boolean, start: number) {
  const { suffix } = await documentIdentity(page);
  const { nodes }: { nodes: AXNode[] } = await page.send("Accessibility.getFullAXTree");
  const lines: string[] = [];
  let index = 0,
    bytes = 0;
  for (const line of traverse(nodes, suffix, interactive)) {
    if (index++ < start) continue;
    bytes += Buffer.byteLength(line) + 1;
    if (lines.length >= 500 || bytes > 32_000)
      return {
        text: lines.join("\n") + `\n… more: snapshot ${interactive ? "-i " : ""}${index - 1}`,
        nextOffset: index - 1,
      };
    lines.push(line);
  }
  return { text: lines.join("\n") };
}
