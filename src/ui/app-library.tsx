import { type ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AppGlyph } from "./navigation.tsx";
import { catalog } from "../core/app-library.ts";
import { changeApp, type AppChange, type LibraryApp } from "./api.ts";
import { localOwner } from "./identity.ts";
import { FindView, modified, move } from "./app-search.tsx";
import { Live } from "./time.tsx";
import "./app-library.css";

type Open = (agent: string, path: string) => void;
type Id = LibraryApp["id"];
function status(app: LibraryApp) {
  if (app.issue) return "Needs attention";
  if (app.updated) return app.workerDisabled ? "Updated · Worker off" : "Updated";
  if (app.update && app.active) return "Update paused";
  if (app.service) return `Service: ${app.service}`;
  if (app.active) return "Setup active";
  if (app.update) return "Update available";
  if (app.status === "added") return "Added";
  return "";
}
function matches(app: LibraryApp, query: string) {
  const entry = catalog[app.id];
  const { name, kind, purpose, details } = entry;
  const keywords = "keywords" in entry ? entry.keywords : "";
  const text = `${name} ${kind} ${purpose} ${details} ${keywords}`.toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
function Shelf({ apps, selected, choose }: { apps: LibraryApp[]; selected: Id | undefined; choose: (id: Id) => void }) {
  return (
    <nav
      aria-label="Ways to work"
      className="app-shelf"
      onKeyDown={(event) => {
        if (modified(event) || !["Home", "End", "ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        move(event, event.key);
      }}
    >
      {!apps.length && <p className="fact-line">No matching apps.</p>}
      {apps.map((app) => {
        const entry = catalog[app.id];
        return (
          <button
            key={app.id}
            data-app={app.id}
            aria-current={selected === app.id || undefined}
            onClick={() => choose(app.id)}
          >
            <AppGlyph icon={app.id} />
            <span>
              <strong>{entry.name}</strong>
              <span>{entry.kind}</span>
              {status(app) && <span className={app.issue ? "fail-fact" : ""}>{status(app)}</span>}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
function SharedFiles({ app, file }: { app: LibraryApp; file: string }) {
  const scripts = app.support.some((name) => name.endsWith(".mjs"));
  return (
    <details>
      <summary>Shared files{scripts ? " · Node.js 26+" : ""}</summary>
      <code>apps/{file}</code>
      {app.support.map((name) => (
        <code key={name}>
          {app.id}/{name}
        </code>
      ))}
      {scripts && <p>Scripts run with host access. Review local changes before running.</p>}
    </details>
  );
}
function Installation({ app }: { app: LibraryApp }) {
  const pending = app.update && !app.issue;
  return (
    <>
      {app.updated && (
        <p role="status">
          <strong>Updated automatically.</strong> Review the source before trusting this copy.
        </p>
      )}
      {app.issue && (
        <p role="alert" className="fail-fact">
          {app.issue}
        </p>
      )}
      {app.workerDisabled && <p>The worker is off. Review it in App settings before enabling it again.</p>}
      {pending && !app.active && <p>Refresh the library to update this copy.</p>}
      {app.active && (
        <p>
          <strong>{app.service ? `Service: ${app.service}.` : "Setup active or interrupted."}</strong>{" "}
          {pending
            ? "Pause or stop work in the app, then refresh the library to update."
            : "Stop in the app before removal."}
        </p>
      )}
    </>
  );
}
function About({ app }: { app: LibraryApp }) {
  const entry = catalog[app.id];
  return (
    <div className="app-reading">
      <h3 tabIndex={-1}>{entry.name}</h3>
      <p>{entry.purpose}</p>
      <Installation app={app} />
      {"stop" in entry && (app.active || app.issue) && (
        <details>
          <summary>Stop without opening the app</summary>
          {entry.stop}
        </details>
      )}
      <img className="app-preview" src={app.preview} alt={`Example: ${entry.example}`} />
      <p>{entry.details}</p>
      <SharedFiles app={app} file={entry.file} />
    </div>
  );
}
type Controls = {
  app: LibraryApp;
  disabled: boolean;
  open: Open;
  change: (input: AppChange) => void;
};
function Confirm({
  id,
  action,
  disabled,
  cancel,
  run,
}: {
  id: Id;
  action: "remove" | "stop";
  disabled: boolean;
  cancel: () => void;
  run: (action: AppChange["action"]) => void;
}) {
  const stop = action === "stop";
  return (
    <footer>
      <p>
        {stop
          ? `Unregister shared/services/${id}? Saved data stays here.`
          : "Remove the shared page and its supporting files? Saved data and independent agents stay here."}
      </p>
      <button className="btn" onClick={cancel}>
        Cancel
      </button>
      <button className="btn primary stop" disabled={disabled} onClick={() => run(action)}>
        {stop ? "Stop service" : "Remove"}
      </button>
    </footer>
  );
}
function Actions({ app, disabled, open, change }: Controls) {
  const [confirm, ask] = useState<"remove" | "stop">();
  const run = (action: AppChange["action"]) => change({ action, id: app.id, expected: app.expected });
  if (confirm)
    return <Confirm id={app.id} action={confirm} disabled={disabled} cancel={() => ask(undefined)} run={run} />;
  if (app.actions.includes("add"))
    return (
      <footer>
        <p>
          Add a shared copy. Opening or refreshing the library updates unmodified apps. Nothing runs or gains trust.
        </p>
        <button className="btn primary" data-action="add" disabled={disabled} onClick={() => run("add")}>
          Add to Apps
        </button>
      </footer>
    );
  if (!app.actions.length && app.status !== "added") return null;
  return (
    <footer>
      {app.actions.includes("stop") && (
        <button className="btn" disabled={disabled} onClick={() => ask("stop")}>
          Stop service…
        </button>
      )}
      {app.actions.includes("remove") && (
        <button className="btn" disabled={disabled} onClick={() => ask("remove")}>
          Remove…
        </button>
      )}
      {app.status === "added" && (
        <button className="btn primary" disabled={disabled} onClick={() => open("workspace", app.path)}>
          Open
        </button>
      )}
    </footer>
  );
}
function useApps() {
  const [apps, setApps] = useState<LibraryApp[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  async function load(input?: AppChange) {
    setBusy(true);
    setError("");
    try {
      setApps(await changeApp(input ?? { action: "sync" }));
    } catch (e) {
      setError(
        `${input ? "Change not confirmed." : "Couldn’t confirm updates. Refresh to retry."} ${(e as Error).message}`,
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  return { apps, busy, error, load };
}
function loadMessage(live: boolean, busy: boolean, error: string) {
  return !live ? "Disconnected." : busy ? "Working…" : error;
}
export function AppShelfDialog({
  name,
  close,
  toolbar,
  selected,
  showing,
  hide,
  children,
}: {
  name: string;
  close: () => void;
  toolbar?: ReactNode;
  selected: string | undefined;
  showing: boolean;
  hide: (() => void) | undefined;
  children: ReactNode;
}) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    if (!selected) return;
    const target = showing
      ? modal.querySelector<HTMLElement>("h3")
      : modal.querySelector<HTMLElement>(`[data-app="${selected}"]`);
    target?.focus();
  }, [selected, showing]);
  function back() {
    if (showing && hide && dialog.current?.querySelector<HTMLElement>(".app-back")?.offsetWidth) hide();
    else close();
  }
  return (
    <dialog
      className="app-library"
      data-detail={showing}
      ref={dialog}
      aria-labelledby={title}
      onKeyDown={(e) => {
        e.stopPropagation();
        // Repeated native Escape requests can close the dialog even if we only went back to the shelf.
        if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) {
          e.preventDefault();
          if (!e.repeat) back();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
    >
      <header>
        {showing && hide && (
          <button className="link app-back" onClick={hide}>
            ‹ All
          </button>
        )}
        <h2 id={title} tabIndex={-1}>
          {name}
        </h2>
        {toolbar}
        <button className="places-clear" aria-label={`Close ${name.toLowerCase()}`} onClick={close}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
function LibraryDialog({ close, open }: { close: () => void; open: Open }) {
  const live = useContext(Live);
  const { apps, busy, error, load } = useApps();
  const [selected, choose] = useState<Id>();
  const [showing, show] = useState(false);
  const [query, search] = useState("");
  const filtered = apps.filter((a) => matches(a, query));
  const app = filtered.find((a) => a.id === selected) ?? filtered[0];
  function select(id: Id) {
    choose(id);
    show(true);
  }

  const disabled = busy || !live;
  const message = loadMessage(live, busy, error);
  return (
    <AppShelfDialog
      name="App library"
      close={close}
      selected={selected}
      showing={showing}
      hide={() => show(false)}
      toolbar={
        <button className="btn small" aria-disabled={disabled} onClick={() => !disabled && void load()}>
          Refresh
        </button>
      }
    >
      {message && (
        <p className={error ? "fail-fact" : ""} role="status">
          {message}
        </p>
      )}
      {!!apps.length && (
        <div className="app-body">
          <div className="app-index" data-view-list="">
            <FindView
              library
              placeholder="Find an app or tool"
              query={query}
              count={filtered.length}
              total={apps.length}
              change={(value) => {
                search(value);
                choose(undefined);
                show(false);
              }}
              openFirst={() => {
                if (filtered[0]) select(filtered[0].id);
              }}
            />
            <Shelf key={query} apps={filtered} selected={app?.id} choose={select} />
          </div>
          {app && (
            <section key={app.id} className="app-details">
              <About app={app} />
              <Actions key={app.expected} {...{ app, open, disabled }} change={load} />
            </section>
          )}
        </div>
      )}
    </AppShelfDialog>
  );
}
export function AppLibraryButton({ open }: { open: Open }) {
  const [shown, setShown] = useState(false);
  const live = useContext(Live);
  if (!localOwner()) return null;
  return (
    <>
      <button
        className="btn small apps-button"
        aria-haspopup="dialog"
        disabled={!live}
        title="Open the library and update unmodified apps"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setShown(true);
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          aria-hidden="true"
        >
          <path d="M2 2h4.5v4.5H2zM2 9.5h4.5V14H2zM9.5 9.5H14V14H9.5zM9 4.25h5.5m-2.75-2.75V7" />
        </svg>
        App library
      </button>
      {shown && (
        <LibraryDialog
          close={() => setShown(false)}
          open={(agent, path) => {
            setShown(false);
            open(agent, path);
          }}
        />
      )}
    </>
  );
}
