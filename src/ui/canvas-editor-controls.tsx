import { useId, type ComponentProps } from "react";
import type { Color, Item } from "../core/canvas.ts";
import { canvasColor } from "./canvas-art.tsx";
import { tools } from "./canvas-editor-tools.ts";
import { type Tool, type Style } from "./canvas-editor-model.ts";
import type { useCommands } from "./canvas-editor-commands.ts";

const paths = {
  select: "M5 3 20 13l-7 1-4 7Z",
  hand: "M7 12V6a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 4 0v6-3a1.5 1.5 0 0 1 3 0v5a8 8 0 0 1-8 8h-1q-4 0-6-3l-5-7a2 2 0 0 1 3-2l2 2Z",
  rect: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Z",
  ellipse: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z",
  diamond: "M12 2 22 12 12 22 2 12Z",
  database: "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  frame: "M7 2v20M17 2v20M2 7h20M2 17h20",
  arrow: "M3 18h8V6h10m-4-4 4 4-4 4",
  text: "M4 8V4h16v4M12 4v16m-4 0h8",
  note: "M4 3h16v11l-7 7H4Zm9 18v-7h7",
  pen: "M3 21l2-6L17 3q1-1 2 0l2 2q1 1 0 2L9 19Zm11-15 4 4M5 15l4 4",
  eraser: "M4 16q-2-2 0-4l9-9q1-1 2 0l6 6q1 1 0 2l-9 9H8ZM8 8l8 8m-4 4h10",
  crop: "M3 8V4h5m8 0h5v4m0 8v4h-5m-8 0H3v-4M8 9h8v6H8Z",
  undo: "M4 11h10a6 6 0 0 1 6 6v2M9 6l-5 5 5 5",
  redo: "M20 11H10a6 6 0 0 0-6 6v2M15 6l5 5-5 5",
  grid: "M5 5h.8M12 5h.8M19 5h.8M5 12h.8M12 12h.8M19 12h.8M5 19h.8M12 19h.8M19 19h.8",
  snap: "M3 4h6v9a3 3 0 0 0 6 0V4h6v9a9 9 0 0 1-18 0ZM3 9h6m6 0h6",
  more: "M4 12h1m6.5 0h1m6.5 0h1",
  zoomIn: "M5 12h14M12 5v14",
  zoomOut: "M5 12h14",
  fit: "M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5",
  shapes: "M3 3h12v12H3ZM21 15a6 6 0 1 0-12 0 6 6 0 1 0 12 0",
};
export function IconButton({
  icon,
  label,
  ...props
}: { icon: keyof typeof paths; label: string } & ComponentProps<"button">) {
  return (
    <button type="button" className="btn ce-icon" aria-label={label} title={label} {...props}>
      <svg
        aria-hidden="true"
        width="19"
        height="19"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={["grid", "more"].includes(icon) ? 2.6 : 1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={paths[icon]} />
      </svg>
    </button>
  );
}

type Commands = ReturnType<typeof useCommands>;
export function Tools({
  tool,
  choose,
  readOnly,
  commands,
  grid,
  snap,
}: {
  tool: Tool;
  choose: (tool: Tool) => void;
  readOnly: boolean;
  commands: Commands;
  grid: [boolean, (value: boolean) => void];
  snap: [boolean, (value: boolean) => void];
}) {
  const menu = useId();
  const extra: Tool[] = ["rect", "ellipse", "diamond", "database", "frame", "eraser"];
  const button = (name: Tool) => {
    const [shortcut, title] = tools[name];
    return (
      <IconButton
        key={name}
        icon={name}
        label={`${title} (${shortcut})`}
        aria-pressed={tool === name}
        onClick={(event) => {
          event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
          choose(name);
        }}
      />
    );
  };
  return (
    <div className="ce-tools" role="group" aria-label="Drawing tools">
      {!readOnly && (
        <div className="ce-history">
          <IconButton icon="undo" label="Undo" disabled={!commands.undo} onClick={commands.undo} />
          <IconButton icon="redo" label="Redo" disabled={!commands.redo} onClick={commands.redo} />
        </div>
      )}
      <div className="ce-pens">
        {button("select")}
        {button("hand")}
        {!readOnly && (
          <>
            <div className="ce-extended">{extra.map(button)}</div>
            <div className="ce-compact">
              <IconButton
                icon={extra.includes(tool) ? tool : "shapes"}
                label="More tools"
                aria-pressed={extra.includes(tool)}
                popoverTarget={menu}
              />
              <div popover="auto" id={menu} className="ce-extra">
                {extra.map(button)}
              </div>
            </div>
            {button("arrow")}
            {button("text")}
            {button("note")}
            {button("pen")}
          </>
        )}
        {button("crop")}
      </div>
      <div className="ce-snaps">
        <IconButton icon="grid" label="Show grid" aria-pressed={grid[0]} onClick={() => grid[1](!grid[0])} />
        {!readOnly && (
          <IconButton
            icon="snap"
            label="Snap to grid and objects"
            aria-pressed={snap[0]}
            onClick={() => snap[1](!snap[0])}
          />
        )}
      </div>
    </div>
  );
}

const colors: Color[] = ["gray", "blue", "teal", "green", "yellow", "orange", "red", "pink", "purple"];
function Field<T extends string>({
  label,
  value,
  values,
  change,
}: {
  label: string;
  value: T;
  values: T[];
  change: (value: T) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => change(e.currentTarget.value as T)}>
        {values.map((v) => (
          <option key={v} value={v}>
            {v[0]!.toUpperCase() + v.slice(1)}
          </option>
        ))}
      </select>
    </label>
  );
}
function LabelStyle({
  value,
  type,
  update,
  shape,
}: {
  value: Style;
  type: Tool;
  update: (style: Style) => void;
  shape: boolean;
}) {
  const size = value.fontSize ?? (type === "arrow" ? 14 : 16);
  const align = value.align ?? (["frame", "note", "text"].includes(type) ? "left" : "center");
  return (
    <>
      <div className="ce-size">
        Text size
        <span>
          <select aria-label="Text size" value={size} onChange={(e) => update({ fontSize: Number(e.target.value) })}>
            {Array.from(new Set([10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 96, size]))
              .sort((a, b) => a - b)
              .map((s) => (
                <option key={s}>{s}</option>
              ))}
          </select>
          <button className="btn" aria-pressed={!!value.bold} onClick={() => update({ bold: !value.bold })}>
            Bold
          </button>
        </span>
      </div>
      {shape && (
        <Field
          label="Alignment"
          value={align}
          values={["left", "center", "right"]}
          change={(align) => update({ align })}
        />
      )}
    </>
  );
}
function StrokeStyle({ type, value, update }: { type: Tool; value: Style; update: (style: Style) => void }) {
  return (
    <>
      {" "}
      {type === "arrow" && (
        <>
          <Field
            label="Route"
            value={value.route ?? "straight"}
            values={["straight", "elbow", "curve"]}
            change={(route) => update({ route })}
          />
          <Field
            label="Arrowhead"
            value={value.head ?? "end"}
            values={["end", "both", "none"]}
            change={(head) => update({ head })}
          />
        </>
      )}
      {type === "pen" && (
        <Field
          label="Width"
          value={String(value.width ?? 3)}
          values={Array.from(new Set([1, 2, 3, 5, 8, 12, 20, 32, value.width ?? 3])).map(String)}
          change={(width) => update({ width: Number(width) })}
        />
      )}
    </>
  );
}
export function Styles({
  tool,
  selected,
  style,
  update,
}: {
  tool: Tool;
  selected: Item[];
  style: Style;
  update: (style: Style) => void;
}) {
  const id = useId();
  const type = selected[0]?.type ?? tool;
  const value: Style = selected[0] ?? style;
  const color = value.color ?? (type === "note" ? "yellow" : "gray");
  const shape = !["pen", "arrow"].includes(type);
  const fill = value.fill ?? (["frame", "text"].includes(type) ? "none" : "soft");
  return (
    <>
      <button className="btn ce-style-toggle" popoverTarget={id}>
        <i style={{ background: canvasColor(color) }} />
        Style
      </button>
      <div className="ce-style" id={id} popover="auto">
        <div className="ce-colors">
          {colors.map((c) => (
            <button
              key={c}
              className="btn"
              title={c}
              aria-label={c}
              aria-pressed={color === c}
              onClick={() => update({ color: c })}
            >
              <i style={{ background: canvasColor(c) }} />
            </button>
          ))}
        </div>
        {shape && (
          <Field label="Fill" value={fill} values={["none", "soft", "solid"]} change={(fill) => update({ fill })} />
        )}
        {type !== "pen" && <LabelStyle value={value} type={type} update={update} shape={shape} />}
        <StrokeStyle {...{ type, value, update }} />
        <label>
          Dashed
          <input
            type="checkbox"
            checked={!!value.dashed}
            onChange={(e) => update({ dashed: e.currentTarget.checked })}
          />
        </label>
      </div>
    </>
  );
}

export function Arrange({ commands }: { commands: Commands }) {
  const n = commands.selected.filter((i) => i.type !== "arrow").length;
  if (n < 2) return null;
  return (
    <div className="ce-arrange">
      {(["x", "y"] as const).map((axis) => (
        <div key={axis}>
          {([0, 0.5, 1, "space"] as const).map((p, i) => {
            const label = (
              axis === "x" ? ["Left", "Center", "Right", "Space X"] : ["Top", "Middle", "Bottom", "Space Y"]
            )[i];
            return (
              <button
                role="menuitem"
                key={p}
                className="btn"
                disabled={p === "space" && n < 3}
                onClick={() => commands.align(axis, p)}
              >
                {label}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
