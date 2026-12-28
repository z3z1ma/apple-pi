import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { catalog } from "../core/app-library.ts";
import { appLibrary, changeApp, type AppChange, type LibraryApp } from "./api.ts";
import { draftAgentRole } from "./composer.tsx";
import { localOwner } from "./identity.ts";
import { Live } from "./time.tsx";
import "./app-library.css";

type Open = (agent: string, path: string) => void;
type Id = LibraryApp["id"];
function status(app: LibraryApp) {
  if (app.issue) return "Needs attention";
  if (app.service) return `Service: ${app.service}`;
  if (app.active) return "Setup active";
  if (app.update) return "Update available";
  if (app.status === "added") return "Added";
  return "";
}
function Shelf({ apps, selected, choose }: { apps: LibraryApp[]; selected: Id; choose: (id: Id) => void }) {
  return (
    <nav aria-label="Ways to work" className="app-shelf">
      {apps.map((app) => {
        const entry = catalog[app.id];
        return (
          <button
            key={app.id}
            data-app={app.id}
            aria-current={selected === app.id || undefined}
            onClick={() => choose(app.id)}
          >
            {app.preview ? (
              <img src={app.preview} alt="" />
            ) : (
              <span className="role-glyph" aria-hidden="true">
                “
              </span>
            )}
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
  return (
    <details>
      <summary>Shared files{app.support.length ? " · Node.js 26+" : ""}</summary>
      <code>apps/{file}</code>
      {app.support.map((name) => (
        <code key={name}>
          {app.id}/{name}
        </code>
      ))}
      {!!app.support.length && (
        <p>The page calls these scripts with host access. Review local changes before running.</p>
      )}
    </details>
  );
}
function About({ app }: { app: LibraryApp }) {
  const entry = catalog[app.id];
  return (
    <div className="app-reading">
      <h3 tabIndex={-1}>{entry.name}</h3>
      <p>{entry.purpose}</p>
      {app.issue && (
        <p role="alert" className="fail-fact">
          {app.issue}
        </p>
      )}

      {"file" in entry ? (
        <>
          {app.preview && <img className="app-preview" src={app.preview} alt={`Example: ${entry.example}`} />}
          <p>{entry.details}</p>
          {app.update && <p>A newer copy is available. Remove this one and add again to update.</p>}
          {app.active && (
            <p>
              <strong>{app.service ? `Service: ${app.service}.` : "Setup active or interrupted."}</strong> Stop in the
              app before removal.
            </p>
          )}
          {"stop" in entry && (app.active || app.issue) && (
            <details>
              <summary>Stop without opening the app</summary>
              {entry.stop}
            </details>
          )}
          <SharedFiles app={app} file={entry.file} />
        </>
      ) : (
        <>
          <div className="app-role">
            <strong>First message</strong>
            {app.role.split("\n\n").map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
type Controls = {
  app: LibraryApp;
  disabled: boolean;
  open: Open;
  draft: () => void;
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
          : "Remove the shared page and its scripts? Saved data and independent agents stay here."}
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
function Actions({ app, disabled, open, draft, change }: Controls) {
  const [confirm, ask] = useState<"remove" | "stop">();
  const run = (action: AppChange["action"]) => change({ action, id: app.id, expected: app.expected });
  if (confirm)
    return <Confirm id={app.id} action={confirm} disabled={disabled} cancel={() => ask(undefined)} run={run} />;
  if (app.role)
    return (
      <footer>
        <p>Review and edit before sending. Sending starts a paid agent. Nothing is installed.</p>
        <button className="btn primary" disabled={disabled} onClick={draft}>
          Draft message
        </button>
      </footer>
    );
  if (app.actions.includes("add"))
    return (
      <footer>
        <p>Add an editable copy to shared Apps. Nothing runs or gains trust.</p>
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
      setApps(await (input ? changeApp(input) : appLibrary()));
    } catch (e) {
      setError(`${input ? "Change not confirmed." : "Couldn’t load the library."} ${(e as Error).message}`);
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
function LibraryDialog({ close, open, onDraft }: { close: () => void; open: Open; onDraft: (() => void) | undefined }) {
  const title = useId();
  const live = useContext(Live);
  const { apps, busy, error, load } = useApps();
  const [selected, choose] = useState<Id>();
  const [showing, show] = useState(false);
  const [draftError, refused] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const app = apps.find((a) => a.id === selected) ?? apps[0];
  const disabled = busy || !live;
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
  function draft() {
    try {
      draftAgentRole(app!.role);
      close();
      onDraft?.();
    } catch (e) {
      refused((e as Error).message);
    }
  }
  const message = loadMessage(live, busy, error || draftError);
  function back() {
    if (showing && dialog.current?.querySelector<HTMLElement>(".app-back")?.offsetWidth) show(false);
    else close();
  }
  return (
    <dialog
      className="app-library"
      data-detail={showing}
      ref={dialog}
      aria-labelledby={title}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
    >
      <header>
        {showing && (
          <button className="link app-back" onClick={() => show(false)}>
            ‹ All
          </button>
        )}
        <h2 id={title} tabIndex={-1}>
          App library
        </h2>
        <button
          className="btn small"
          disabled={disabled}
          onClick={() => {
            refused("");
            void load();
          }}
        >
          Refresh
        </button>
        <button className="places-clear" aria-label="Close app library" onClick={close}>
          ×
        </button>
      </header>
      {message && (
        <p className={error || draftError ? "fail-fact" : ""} role="status">
          {message}
        </p>
      )}
      {app && (
        <div className="app-body">
          <Shelf
            apps={apps}
            selected={app.id}
            choose={(id) => {
              refused("");
              choose(id);
              show(true);
            }}
          />
          <section key={app.id} className="app-details">
            <About app={app} />
            <Actions key={app.expected} {...{ app, open, draft, disabled }} change={load} />
          </section>
        </div>
      )}
    </dialog>
  );
}
export function AppLibraryButton({ open, onDraft }: { open: Open; onDraft?: () => void }) {
  const [shown, setShown] = useState(false);
  if (!localOwner()) return null;
  return (
    <>
      <button
        className="btn small apps-button"
        aria-haspopup="dialog"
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
          onDraft={onDraft}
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
