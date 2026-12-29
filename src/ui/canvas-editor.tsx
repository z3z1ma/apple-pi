import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Box, CanvasRef, Diagram, Item } from "../core/canvas.ts";
import { canvasBounds, expand, itemMap } from "../core/canvas-geometry.ts";
import type { Collaboration } from "./canvas-presence.tsx";
import { CanvasAdvice, type CanvasReview } from "./canvas-advice.tsx";
import { CanvasStage, type CanvasStageHandle } from "./canvas-stage.tsx";
import { clearMenuPoint, menuItems, onMenuKeys, showMenu, type MenuPoint } from "./context-menu.ts";
import { useCommands } from "./canvas-editor-commands.ts";
import { Arrange, IconButton, Styles, Tools } from "./canvas-editor-controls.tsx";
import { type Style, type Tool } from "./canvas-editor-model.ts";
import "./canvas-editor.css";

type Action = "attach" | "link" | "png";
type Props = Collaboration & {
  guest?: boolean | undefined;
  review?: CanvasReview | undefined;
  document: Diagram;
  change: (doc: Diagram) => void;
  focus?: CanvasRef | undefined;
  readOnly: boolean;
  share: (action: Action, box: Box, ids?: string[]) => void;
  header: ReactNode;
  busy: (active: boolean) => void;
};

function target(items: Item[], selected: Item[], crop: Box | null) {
  if (crop) return { box: crop, label: `Area · ${Math.round(crop.w)} × ${Math.round(crop.h)}`, ids: undefined };
  if (selected.length)
    return {
      box: expand(canvasBounds(selected, itemMap(items)), 16),
      label: `${selected.length} selected`,
      ids: selected.map((item) => item.id),
    };
  return { box: expand(canvasBounds(items), 24), label: "Entire canvas", ids: undefined };
}

function hint(tool: Tool, readOnly: boolean) {
  if (tool === "crop") return "Drag around the area to share";
  if (readOnly) return "Select objects or capture an area to share";
  if (tool === "arrow") return "Drag between shapes to connect them";
  if (tool === "hand") return "Drag to pan · Pinch to zoom";
  if (tool === "select") return "Double-click to write · Space + drag to pan";
  if (tool === "eraser") return "Drag over objects to erase";
  if (tool === "pen") return "Drag to draw · Esc to finish";
  return "Click to place · Drag to size";
}

type Sharing = { guest: boolean; scope: string; canShare: boolean; attach: (action: Action) => void };
function AttachButton({ guest, scope, canShare, attach }: Sharing) {
  if (guest) return null;
  return (
    <button
      className="btn primary ce-attach"
      aria-label="Attach to chat"
      title={`Attach to chat: ${scope}`}
      disabled={!canShare}
      onClick={() => attach("attach")}
    >
      Attach<span>to chat</span>
    </button>
  );
}

type Commands = ReturnType<typeof useCommands>;
function CommandList({
  commands,
  readOnly,
  clear,
  scope,
  fit,
  attach,
  canShare,
  guest,
  all,
}: Sharing & {
  commands: Commands;
  readOnly: boolean;
  clear: () => void;
  fit: () => void;
  all: () => void;
}) {
  const { selected, edit, clone, remove, layer, undo, redo } = commands;
  const picked = !!selected.length && !readOnly;
  return (
    <>
      <strong>{scope}</strong>
      {!guest && (
        <>
          <button role="menuitem" disabled={!canShare} onClick={() => attach("attach")}>
            Attach to chat
          </button>
          <button role="menuitem" disabled={!canShare} onClick={() => attach("link")}>
            Copy link
          </button>
        </>
      )}
      <button role="menuitem" disabled={!canShare} onClick={() => attach("png")}>
        Download PNG
      </button>
      <hr />
      {picked && (
        <>
          {edit && (
            <button role="menuitem" onClick={edit}>
              Edit label
            </button>
          )}
          <button role="menuitem" onClick={clone}>
            Duplicate
          </button>
          <button role="menuitem" onClick={() => layer(true)}>
            Bring to front
          </button>
          <button role="menuitem" onClick={() => layer(false)}>
            Send to back
          </button>
          <Arrange commands={commands} />
          <button role="menuitem" className="ce-delete" onClick={remove}>
            Delete
          </button>
          <hr />
        </>
      )}
      {!readOnly && (
        <div className="ce-narrow">
          <button role="menuitem" disabled={!undo} onClick={undo}>
            Undo
          </button>
          <button role="menuitem" disabled={!redo} onClick={redo}>
            Redo
          </button>
        </div>
      )}
      <button role="menuitem" onClick={fit}>
        Zoom to fit
      </button>
      <button role="menuitem" onClick={all}>
        Select all
      </button>
      <button role="menuitem" onClick={clear}>
        Clear selection
      </button>
    </>
  );
}

function useSelection(focus: CanvasRef | undefined, items: Item[]) {
  const [ids, set] = useState<string[]>([]);
  const [crop, region] = useState<Box | null>(null);
  const select = (ids: string[]) => {
    set(ids);
    region(null);
  };
  const setCrop = (box: Box | null) => {
    region(box);
    set([]);
  };
  const key = JSON.stringify(focus);
  useLayoutEffect(() => {
    if (focus?.ids?.length) select(focus.ids);
    else setCrop(focus?.box ?? null);
  }, [key]);
  const map = itemMap(items);
  const selection = ids.filter((id) => map.has(id));
  if (selection.length !== ids.length) set(selection);
  return { selection, select, crop, setCrop };
}

function canStyle(tool: Tool, selected: boolean, readOnly: boolean, crop: Box | null) {
  return !readOnly && !crop && (selected || !["select", "hand", "crop", "eraser"].includes(tool));
}
function zoomText(zoom: number) {
  return zoom < 0.005 ? "<1%" : `${Math.round(zoom * 100)}%`;
}
export function CanvasEditor(props: Props) {
  const {
    document: { items },
    focus,
    readOnly,
    header,
    presence,
    jump,
    guest,
    share,
    busy,
  } = props;
  const stage = useRef<CanvasStageHandle>(null);
  const [zoom, onZoom] = useState(1);
  const grid = useState(true),
    snap = useState(true);
  const [tool, setTool] = useState<Tool>("select");
  const [defaults, setDefaults] = useState<Partial<Record<Tool, Style>>>({});
  const style = defaults[tool] ?? {};
  const selection = useSelection(focus, items);
  const { select, crop } = selection;
  function choose(next: Tool) {
    if (readOnly && !["select", "hand", "crop"].includes(next)) return;
    stage.current?.cancel();
    if (next !== "select" && next !== "hand") select([]);
    setTool(next);
    stage.current?.focus();
  }
  function fit() {
    stage.current?.fit(scope.box);
  }
  const commands = useCommands({ ...props, ...selection, stage, choose, fit });
  const scope = target(items, commands.selected, crop);
  const canShare = !!items.length;
  const attach = (action: Action) => share(action, scope.box, scope.ids);
  const sharing = { guest: !!guest, scope: scope.label, canShare, attach };
  const [point, context] = useState<MenuPoint | null>(null);
  const menu = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useLayoutEffect(() => {
    if (!point) return;
    showMenu(menu.current!, trigger.current!, point);
  }, [point]);
  const selected = commands.selected.length > 0;
  const showStyle = canStyle(tool, selected, readOnly, crop);
  function update(patch: Style) {
    if (selected) commands.style(patch);
    else setDefaults({ ...defaults, [tool]: { ...style, ...patch } });
  }
  function shareAction() {
    if (!props.review) return <AttachButton {...sharing} />;
    return (
      <CanvasAdvice
        key={props.review.room.id}
        {...props.review}
        items={items}
        scope={scope}
        add={(note, fail) => {
          if (!commands.commit([...items, note], [note.id], fail)) return false;
          setTool("select");
          stage.current!.fit(note);
          requestAnimationFrame(() => stage.current?.focus());
          return true;
        }}
      />
    );
  }
  return (
    <div className="canvas-editor" {...commands.events}>
      <div className="ce-head">
        <div className="ce-board">{header}</div>
        {shareAction()}
        <IconButton icon="more" label="Canvas actions" aria-haspopup="menu" ref={trigger} popoverTarget={menuId} />
      </div>
      <Tools {...{ tool, choose, readOnly, commands, grid, snap }} />
      <CanvasStage
        {...selection}
        {...{ ref: stage, items, tool, setTool, style, onZoom, readOnly, busy, focus, presence, jump }}
        baseline={commands.baseline}
        grid={grid[0]}
        snap={snap[0]}
        commit={commands.commit}
        context={(x, y) => context({ x, y })}
      />
      <div className="ce-bottom">
        <div className="ce-zoom">
          <IconButton icon="zoomOut" label="Zoom out" onClick={() => stage.current?.zoom(0.8)} />
          <button className="btn" title="Reset zoom" onClick={() => stage.current?.zoom(1 / zoom)}>
            {zoomText(zoom)}
          </button>
          <IconButton icon="zoomIn" label="Zoom in" onClick={() => stage.current?.zoom(1.25)} />
          <IconButton icon="fit" label="Fit canvas (1)" onClick={() => stage.current?.fit()} />
        </div>
        <span className="ce-status" role="status">
          {crop || selected ? scope.label : hint(tool, readOnly)}
        </span>
        {showStyle && <Styles {...{ tool, style, update, selected: commands.selected }} />}
        {crop && (
          <button className="btn" onClick={() => select([])}>
            Clear area
          </button>
        )}
      </div>
      <div
        className="ce-menu"
        role="menu"
        onKeyDown={onMenuKeys}
        aria-label="Canvas actions"
        popover="auto"
        id={menuId}
        ref={menu}
        onClick={(e) => {
          if ((e.target as Element).closest("button")) e.currentTarget.hidePopover();
        }}
        onToggle={(e) => {
          if (e.newState === "closed") {
            context(null);
            clearMenuPoint(e.currentTarget);
          } else menuItems(e.currentTarget)[0]?.focus({ preventScroll: true });
        }}
      >
        <CommandList
          {...{ commands, readOnly, fit, ...sharing }}
          clear={() => select([])}
          all={() => select(items.map((item) => item.id))}
        />
        <div className="ce-narrow">
          <button role="menuitem" onClick={() => grid[1](!grid[0])}>
            {grid[0] ? "Hide" : "Show"} grid
          </button>
          {!readOnly && (
            <button role="menuitem" onClick={() => snap[1](!snap[0])}>
              {snap[0] ? "Disable" : "Enable"} snapping
            </button>
          )}
        </div>
      </div>
      {commands.error && (
        <div role="alert" className="ce-error">
          {commands.error}
          <button className="btn" onClick={() => commands.report("")}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
