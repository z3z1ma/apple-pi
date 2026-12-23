import { useRef, useState } from "react";
import type { HostState } from "../api.ts";
import { Finder, Icon, Tool, type Navigate } from "./controls.tsx";
import type { AgentGroup, Scene } from "./model.ts";

type Navigation = Navigate & { scene: Scene; state: HostState; expand: (id: string | null) => void };

function ancestors(scene: Scene) {
  const path = [];
  const byName = new Map(scene.all.map((a) => [a.name, a]));
  let current = scene.focus;
  while (current.parent) {
    const parent = byName.get(current.parent);
    if (!parent || parent.depth >= current.depth) break;
    path.push(parent);
    current = parent;
  }
  return path.reverse();
}
function Trail({ scene, center }: Pick<Navigation, "scene" | "center">) {
  const dialog = useRef<HTMLDialogElement>(null);
  const path = ancestors(scene);
  const parent = path.at(-1);
  if (!parent) return null;
  return (
    <>
      {path.length > 1 && (
        <>
          <Tool icon="more" label="Show ancestors" action={() => dialog.current?.showModal()} />
          <dialog ref={dialog} className="nu-picker" aria-label="Ancestors">
            <header className="nu-query">
              <h2>Path to {scene.focus.name}</h2>
              <Tool icon="close" label="Close path" action={() => dialog.current?.close()} />
            </header>
            <div className="nu-results">
              {path.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="nu-event"
                  onClick={() => {
                    dialog.current?.close();
                    center(a.name);
                  }}
                >
                  <Icon name="up" />
                  {a.name}
                </button>
              ))}
            </div>
          </dialog>
        </>
      )}
      <button
        type="button"
        className="nu-parent"
        aria-label={`Zoom out to ${parent.name}`}
        title={`Zoom out to ${parent.name}`}
        onClick={() => center(parent.name)}
      >
        <Icon name="up" />
        <span>{parent.name}</span>
      </button>
      <span aria-hidden="true" className="nu-separator">
        /
      </span>
    </>
  );
}
function GroupButton({ group, choose }: { group: AgentGroup; choose: () => void }) {
  return (
    <button className="nu-event" type="button" onClick={choose} aria-label={`Expand ${group.label}`}>
      <Icon name="group" />
      <span>{group.label}</span>
      <small>
        {group.progress ?? `${group.active} active`} · {group.members.length} agents
      </small>
    </button>
  );
}
function Groups({ scene, expand, inspect }: Navigation) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, show] = useState(false);
  const groups = scene.groups ?? [];
  const current = groups.find((g) => g.id === scene.expanded);
  if (!groups.length) return null;
  const label = current ? `Members of ${current.label}` : "Agent groups";
  return (
    <>
      <Tool
        icon="group"
        active={!!current}
        label={label}
        action={() => {
          show(true);
          dialog.current?.showModal();
        }}
      />
      <dialog ref={dialog} className="nu-picker" aria-label={label} onClose={() => show(false)}>
        <header className="nu-query">
          <h2>{current?.label ?? label}</h2>
          <Tool icon="close" label="Close groups" action={() => dialog.current?.close()} />
        </header>
        {shown && (
          <div className="nu-results">
            {current
              ? current.members.map((a) => (
                  <button
                    type="button"
                    className="nu-event"
                    key={a.id}
                    onClick={() => {
                      dialog.current?.close();
                      inspect(a.name);
                    }}
                  >
                    <i className="nu-dot" data-status={a.status} />
                    <span>{a.name}</span>
                    <small>{a.activity}</small>
                  </button>
                ))
              : groups.map((group) => (
                  <GroupButton
                    key={group.id}
                    group={group}
                    choose={() => {
                      dialog.current?.close();
                      expand(group.id);
                    }}
                  />
                ))}
          </div>
        )}
      </dialog>
    </>
  );
}
export function Navigation(props: Navigation) {
  return (
    <nav className="nu-path" aria-label="Agent path">
      <Trail {...props} />
      <Finder {...props} />
      <Groups {...props} />
    </nav>
  );
}
export function Expanded({
  scene,
  expand,
  page,
}: Pick<Navigation, "scene" | "expand"> & { page: (index: number) => void }) {
  const group = scene.groups?.find((g) => g.id === scene.expanded);
  if (!group) return null;
  const range = scene.window;
  return (
    <div className="nu-expanded" role="group" aria-label={group.label}>
      <button
        type="button"
        title={`Collapse ${group.label}`}
        aria-label={`Collapse ${group.label}`}
        onClick={() => expand(null)}
      >
        <Icon name="group" />
        <span>{group.label}</span>
        {(!range || range.pages === 1) && group.members.length}
        <Icon name="close" />
      </button>
      {range && range.pages > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous agents"
            title="Previous agents"
            onClick={() => page((range.index + range.pages - 1) % range.pages)}
          >
            <Icon name="previous" />
          </button>
          <output aria-live="polite">
            {range.start}–{range.end} / {range.total}
          </output>
          <button
            type="button"
            aria-label="Next agents"
            title="Next agents"
            onClick={() => page((range.index + 1) % range.pages)}
          >
            <Icon name="next" />
          </button>
        </>
      )}
    </div>
  );
}
