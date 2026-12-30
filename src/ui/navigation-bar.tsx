import { AppSettingsButton } from "./app-workers.tsx";
import { useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { navigationIcons } from "../core/desktop-preferences.ts";
import { useRowMenu } from "./file-menu.tsx";
import { useRailHandles } from "./rail-layout.tsx";
import { go, openSplit } from "./route.ts";
import { AppGlyph, type DestinationSpec } from "./navigation.tsx";
import { customize, move, navigationDrop, remove, reset, reveal, type useNavigation } from "./navigation-model.ts";

type Props = { space: string; nav: ReturnType<typeof useNavigation>; destinations: Map<string, DestinationSpec> };
function launch(d: DestinationSpec, split: boolean) {
  if (split && d.path) openSplit(d.path);
  else if (d.open) d.open();
  else if (d.path) go(d.path);
}
function EditShortcut({ space, id, d, close }: { space: string; id: string; d: DestinationSpec; close: () => void }) {
  const [icon, setIcon] = useState(d.app?.icon);
  const [label, setLabel] = useState(d.app?.label ?? "");
  return (
    <form
      className="shortcut-edit"
      onSubmit={(e) => {
        e.preventDefault();
        customize(space, id, { icon, label: label.trim() || undefined });
        close();
      }}
    >
      <strong>{d.origin}</strong>
      <label>
        Short label
        <input
          autoFocus
          type="text"
          maxLength={24}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="App title"
        />
      </label>
      <div className="shortcut-icons" role="group" aria-label="Icon">
        {d.defaultIcon && !navigationIcons.some((name) => name === d.defaultIcon) && (
          <button
            type="button"
            title="App icon"
            aria-label="App icon"
            aria-pressed={icon === undefined}
            onClick={() => setIcon(undefined)}
          >
            <AppGlyph icon={d.defaultIcon} />
          </button>
        )}
        {navigationIcons.map((name) => (
          <button
            key={name}
            type="button"
            title={name}
            aria-label={name}
            aria-pressed={icon === name}
            onClick={() => setIcon(name)}
          >
            <AppGlyph icon={name} />
          </button>
        ))}
      </div>
      <footer>
        <button
          type="button"
          className="link"
          onClick={() => {
            setLabel("");
            setIcon(undefined);
          }}
        >
          Use app defaults
        </button>
        <button type="button" className="btn" onClick={close}>
          Cancel
        </button>
        <button className="btn primary">Save</button>
      </footer>
    </form>
  );
}
function control(title: string, label: string, action: () => void, disabled = false) {
  return (
    <button type="button" disabled={disabled} title={title} aria-label={title} onClick={action}>
      {label}
    </button>
  );
}
function NavigationList({
  space,
  shown,
  hidden,
  destinations,
  close,
  edit,
}: {
  space: string;
  shown: string[];
  hidden: string[];
  destinations: Props["destinations"];
  close: () => void;
  edit: (id: string) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  function row(id: string, i: number, visible: boolean) {
    const d = destinations.get(id)!;
    const focus = () =>
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-customize="${id}"] button`)?.focus());
    function shift(by: number) {
      move(space, id, shown[i + by], by > 0);
      focus();
    }
    return (
      <div key={id} className="navigation-item" data-customize={id}>
        <button
          type="button"
          className={visible ? "" : `browse-${id}`}
          aria-current={d.current}
          title={d.origin ?? d.title}
          onClick={(e) => {
            close();
            launch(d, e.shiftKey);
          }}
        >
          {d.icon}
          <bdi>{d.title}</bdi>
        </button>
        {!visible ? (
          control(`Show ${d.title}`, "Show", () => {
            reveal(space, id);
            focus();
          })
        ) : (
          <>
            {d.app && control(`Edit ${d.title}`, "Edit", () => edit(id))}
            {control(`Move ${d.title} up`, "↑", () => shift(-1), !i)}
            {control(`Move ${d.title} down`, "↓", () => shift(1), i === shown.length - 1)}
            {control(`${d.app ? "Remove" : "Hide"} ${d.title}`, d.app ? "Remove" : "Hide", () => {
              remove(space, id);
              focus();
            })}
          </>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="navigation-items">
        {!!hidden.length && (
          <>
            <h3 className="label">Hidden</h3>
            {hidden.map((id, i) => row(id, i, false))}
          </>
        )}
        {!!shown.length && (
          <>
            <h3 className="label">In navigation</h3>
            {shown.map((id, i) => row(id, i, true))}
          </>
        )}
      </div>
      <footer>
        {confirm ? (
          <>
            <span>Reset order and remove app shortcuts?</span>
            <button className="btn" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              className="btn"
              onClick={() => {
                reset(space);
                setConfirm(false);
              }}
            >
              Reset
            </button>
          </>
        ) : (
          <>
            <span>Only you · This workspace</span>
            <button className="btn" onClick={() => setConfirm(true)}>
              Restore defaults…
            </button>
          </>
        )}
      </footer>
    </>
  );
}
export function NavigationBar({ space, nav, destinations }: Props) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const menu = useRowMenu();
  const hidden = nav.hidden.filter((key) => destinations.has(key));
  const shown = nav.order.filter((key) => destinations.has(key) && !nav.hidden.some((h) => h === key));
  const scroll = useRef<HTMLDivElement>(null);
  const active = shown.find((key) => destinations.get(key)?.current);
  useLayoutEffect(() => {
    if (!active) return;
    const list = scroll.current!;
    const observer = new ResizeObserver(() => {
      list.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [active, nav]);
  const drag = useRailHandles("navigation", shown, (key) => key);
  const [editing, edit] = useState<string>();
  const current = editing && destinations.get(editing);
  function customizeBar(key?: string) {
    edit(key);
    more.current?.focus();
    panel.current!.showPopover();
  }
  function context(event: MouseEvent<HTMLElement>, key: string, d: DestinationSpec) {
    const path = d.path;
    menu.show(event, [
      ...(path ? [{ label: "Open in split", detail: "Shift-click", run: () => openSplit(path) }] : []),
      ...(d.app ? [{ label: "Edit shortcut…", detail: "Change the label or icon", run: () => customizeBar(key) }] : []),
      {
        label: d.app ? "Remove from navigation" : "Hide from navigation",
        detail: d.app ? "Keep the app in your collection" : "Find it under More",
        run: () => {
          remove(space, key);
          more.current?.focus();
        },
      },
      { label: "Customize navigation…", detail: "Reorder or restore destinations", run: () => customizeBar() },
    ]);
  }
  return (
    <>
      <div ref={scroll} className="navigation-scroll">
        {shown.map((key) => {
          const d = destinations.get(key)!;
          return (
            <div className="destination" key={key} data-route={d.title}>
              <button
                className={`row go browse-${key}`}
                {...drag(key, d.path, navigationDrop(space, key))}
                data-place={key}
                title={[d.title, d.origin, d.description].filter(Boolean).join("\n")}
                aria-current={d.current}
                aria-keyshortcuts={d.path ? "Shift+Enter" : undefined}
                aria-description={[
                  d.origin,
                  d.description,
                  d.path ? "Shift-click or press Shift + Enter to open in split." : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                onClick={(e) => launch(d, e.shiftKey)}
                onContextMenu={(e) => context(e, key, d)}
              >
                {d.icon}
                <span className="rail-label">{d.title}</span>
                {d.badge}
              </button>
            </div>
          );
        })}
      </div>
      <button
        ref={more}
        className="row go navigation-more"
        title="More · Customize navigation"
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-current={hidden.some((key) => destinations.get(key)?.current)}
      >
        <svg viewBox="0 0 18 18" aria-hidden="true">
          {[4, 9, 14].map((x) => (
            <circle key={x} cx={x} cy="9" r="1" />
          ))}
        </svg>
        <span className="rail-label">More</span>
      </button>
      <div
        className="navigation-panel"
        ref={panel}
        id={id}
        role="dialog"
        aria-label="Navigation"
        popover="auto"
        onToggle={(e) => {
          if (e.newState === "closed") edit(undefined);
        }}
      >
        <header>
          <strong>{current ? "Edit shortcut" : "Navigation"}</strong>
          {!current && <AppSettingsButton />}
          <button className="places-clear" popoverTarget={id} aria-label="Close navigation">
            ×
          </button>
        </header>
        {current && editing ? (
          <EditShortcut key={editing} space={space} id={editing} d={current} close={() => edit(undefined)} />
        ) : (
          <NavigationList
            space={space}
            destinations={destinations}
            shown={shown}
            hidden={hidden}
            close={() => panel.current!.hidePopover()}
            edit={edit}
          />
        )}
      </div>
      {menu.layer}
    </>
  );
}
