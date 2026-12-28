// A bundled app becomes an ordinary shared instrument. Only Open enters the instrument trust flow.
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { catalog, githubLogin } from "../core/app-library.ts";
import { appLibrary, changeApp, type AppChange, type LibraryApp } from "./api.ts";
import { localOwner } from "./identity.ts";
import { Live } from "./time.tsx";
import { fileName } from "./views/file-facts.ts";
import "./app-library.css";

const modes = {
  demo: ["Demo", "Sample requests only. No GitHub access."],
  snapshot: ["Snapshot", "Read GitHub once when you add the app."],
  live: ["Live", "Read now and every 10 minutes, even with the app closed."],
} as const;
const actions = { add: "Add", remove: "Remove", stop: "Stop polling", restore: "Restore", erase: "Erase data" };
type Mode = keyof typeof modes;
type Open = (agent: string, path: string) => void;

function appStatus(app: LibraryApp) {
  if (app.status === "incomplete" && !app.mode && !app.actions.length) return "";
  const status = { available: "", added: "Added", saved: "Data saved", incomplete: "Incomplete" }[app.status];
  return [
    status,
    app.mode && modes[app.mode][0],
    app.login && `@${app.login}`,
    app.service && `Service: ${app.service}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Preview({ app }: { app: LibraryApp }) {
  const [failed, setFailed] = useState(false);
  if (failed || !app.preview) return <span className="app-preview empty">Preview unavailable</span>;
  return (
    <img
      className="app-preview"
      src={app.preview}
      alt={`Example: ${catalog[app.id].example}`}
      onError={() => setFailed(true)}
    />
  );
}

function Browse({ apps, choose }: { apps: LibraryApp[]; choose: (id: LibraryApp["id"]) => void }) {
  if (!apps.length) return null;
  return (
    <>
      <p>Add a built-in app as a shared instrument. Browsing these previews doesn’t run the apps.</p>
      <div className="app-shelf">
        {apps.map((app) => (
          <button key={app.id} data-app={app.id} onClick={() => choose(app.id)}>
            <Preview app={app} />
            <span className="app-shelf-line">
              <strong>{catalog[app.id].name}</strong>
              <span>Details →</span>
            </span>
            <span>{catalog[app.id].purpose}</span>
            <span className="fact-line">{app.issue ? "Needs attention" : appStatus(app)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function useSetup() {
  const [mode, setMode] = useState<Mode>("demo");
  const [login, setLogin] = useState("");
  const invalid = mode !== "demo" && !githubLogin.test(login.trim());
  return { mode, setMode, login, setLogin, invalid };
}
function Setup({ mode, setMode, login, setLogin, invalid }: ReturnType<typeof useSetup>) {
  const group = useId();
  return (
    <>
      <fieldset className="app-modes">
        <legend>Data source</legend>
        {(["demo", "snapshot", "live"] as const).map((id) => (
          <label key={id}>
            <input type="radio" name={group} checked={mode === id} onChange={() => setMode(id)} />
            <span>
              <strong>{modes[id][0]}</strong> {modes[id][1]}
            </span>
          </label>
        ))}
      </fieldset>
      {mode !== "demo" && (
        <label className="app-login">
          GitHub username
          <input
            type="text"
            value={login}
            aria-invalid={!!login && invalid}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) => setLogin(event.target.value)}
          />
          {login && invalid ? (
            <span className="fail-fact">
              Enter a username of up to 39 letters, digits or internal hyphens, without @.
            </span>
          ) : (
            <span>
              Must match the account signed in to <code>gh</code> on this host. No @ or token.
            </span>
          )}
        </label>
      )}
    </>
  );
}

function AppInfo({ app }: { app: LibraryApp }) {
  const github = app.id === "github-reviews";
  return (
    <>
      <p className="fact-line">{appStatus(app)}</p>
      {app.issue && (
        <p className="fail-fact" role="alert">
          {app.issue}
        </p>
      )}
      {app.update && (
        <p>
          New version bundled.{" "}
          {app.status === "saved"
            ? "Restore to update."
            : `Remove, then ${github ? "restore" : "add again"} to update.`}
        </p>
      )}
      {app.status === "saved" && (
        <p>
          Your snapshot, review marks and snoozes are saved. Restore the same setup or erase the data to choose a new
          source.
        </p>
      )}
      <p>{catalog[app.id].details}</p>
      <p className="fact-line">Shared · Instruments / {fileName(app.path)}</p>
    </>
  );
}

function Details({
  app,
  review,
  open,
  disabled,
  config,
}: {
  app: LibraryApp;
  review: (input: AppChange) => void;
  open: Open;
  disabled: boolean;
  config: ReturnType<typeof useSetup>;
}) {
  const { mode, login } = config;
  const setup = app.id === "github-reviews" && app.actions.includes("add");
  const invalid = setup && config.invalid;
  function propose(action: AppChange["action"]) {
    const input = { id: app.id, expected: app.expected, action };
    review(setup && action === "add" ? { ...input, mode, ...(mode !== "demo" && { login: login.trim() }) } : input);
  }
  return (
    <div className="app-details">
      <div>
        <Preview app={app} />
        <p>{catalog[app.id].purpose}</p>
      </div>
      <div>
        <AppInfo app={app} />
        {setup && <Setup {...config} />}
        <div className="app-buttons">
          {app.actions.map((action) => (
            <button
              className={`btn ${action === "add" || action === "restore" ? "primary" : ""}`}
              key={action}
              data-action={action}
              disabled={disabled || (action === "add" && invalid)}
              onClick={() => propose(action)}
            >
              {actions[action]}…
            </button>
          ))}
          {app.status === "added" && (
            <button className="btn primary" disabled={disabled} onClick={() => open("workspace", app.path)}>
              Open
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Consequences({ app, input }: { app: LibraryApp; input: AppChange }) {
  const { action } = input;
  const github = app.id === "github-reviews";
  if (action === "erase")
    return (
      <>
        Permanently delete the shared GitHub snapshot, local review marks, snoozes and desk files. This can’t be undone.
        Host history and GitHub credentials are unaffected.
      </>
    );
  if (action === "stop") return <>Unregister the polling service. Any saved data will stay on this host.</>;
  if (action === "remove")
    return (
      <>
        Remove <strong>{fileName(app.path)}</strong> from shared Instruments.
        {app.mode === "live" && " Stop the polling service."}
        {github && " Any snapshot, review marks and snoozes stay on this host. Running review agents won’t stop."}
      </>
    );
  return <Install app={app} input={input} />;
}
function Install({ app, input }: { app: LibraryApp; input: AppChange }) {
  const github = app.id === "github-reviews";
  const { action } = input;
  const mode = input.mode ?? app.mode;
  return (
    <>
      <p>
        Add <strong>{fileName(app.path)}</strong> to shared Instruments. This doesn’t open the page or grant trust.
      </p>
      {github && (
        <p>
          Install the desk script on the host. Review marks and snoozes are shared, not personal. Treat the snapshot as
          visible to workspace users and agents.
        </p>
      )}
      {mode === "demo" && <p>Use {action === "restore" ? "saved" : "sample"} demo data. No GitHub access.</p>}
      {(mode === "snapshot" || mode === "live") && (
        <>
          <p>
            <strong>
              {modes[mode][0]} · @{input.login ?? app.login}
            </strong>{" "}
            —{" "}
            {action === "restore"
              ? "Reuse the saved snapshot."
              : "Read github.com now using the host’s gh credentials."}{" "}
            {mode === "live" &&
              "Register a host service to read with gh every 10 minutes, even when closed. Polling may start immediately."}
          </p>
          <p>
            Only use a trusted private workspace. This shares private PR titles, authors, paths, review and commit
            metadata. The collector doesn’t download code or store credentials.
          </p>
          <p>
            Requesting an agent review is optional. It can incur model costs and share private code with the model
            provider.
          </p>
        </>
      )}
    </>
  );
}

function confirmLabel(input: AppChange, app: LibraryApp) {
  if (input.action === "restore" && app.mode === "live") return "Restore & resume sync";
  if (input.mode === "demo") return "Add demo";
  if (input.mode === "snapshot") return "Read once & add";
  if (input.mode === "live") return "Start sync & add";
  return actions[input.action];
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

function Consent({
  app,
  input,
  title,
  busy,
  submit,
  back,
}: {
  app: LibraryApp;
  input: AppChange;
  title: string;
  busy: boolean;
  submit: () => void;
  back: () => void;
}) {
  const live = useContext(Live);
  return (
    <div className="form">
      <h2 tabIndex={-1} id={title}>
        {actions[input.action]} · {catalog[app.id].name}
      </h2>
      <div className="app-impact">
        <Consequences {...{ app, input }} />
        {busy && <p role="status">Closing won’t cancel the request. Reopen the library to check the result.</p>}
        {!live && <strong role="alert">Disconnected.</strong>}
      </div>
      <div className="row">
        <button className="btn" onClick={back}>
          {busy ? "Close" : "Cancel"}
        </button>
        <button
          className={`btn primary ${input.action === "erase" ? "stop" : ""}`}
          disabled={!live || busy}
          onClick={submit}
        >
          {busy ? "Working…" : confirmLabel(input, app)}
        </button>
      </div>
    </div>
  );
}

function LibraryHeading({
  app,
  title,
  busy,
  back,
  close,
  refresh,
}: {
  app: LibraryApp | undefined;
  title: string;
  busy: boolean;
  back: () => void;
  close: () => void;
  refresh: () => void;
}) {
  return (
    <header>
      {app && (
        <button className="link" onClick={back}>
          ‹ App library
        </button>
      )}
      <h2 tabIndex={-1} id={title}>
        {app ? catalog[app.id].name : "App library"}
      </h2>
      <button className="btn small" disabled={busy} onClick={refresh}>
        Refresh
      </button>
      <button className="places-clear" aria-label="Close app library" onClick={close}>
        ×
      </button>
    </header>
  );
}

function useLibraryFocus(selected: LibraryApp["id"] | undefined, input: AppChange | undefined) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previous = useRef<string>("");
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    const target = previous.current && modal.querySelector<HTMLElement>(previous.current);
    (target || modal.querySelector<HTMLElement>("h2"))?.focus();
    previous.current = input ? `[data-action="${input.action}"]:enabled` : `[data-app="${selected}"]`;
  }, [selected, input]);
  return dialog;
}

function LibraryDialog({ close, open }: { close: () => void; open: Open }) {
  const title = useId();
  const live = useContext(Live);
  const { apps, busy, error, load } = useApps();
  const [selected, choose] = useState<LibraryApp["id"]>();
  const app = apps.find((a) => a.id === selected);
  const [input, review] = useState<AppChange>();
  const config = useSetup();
  const dialog = useLibraryFocus(selected, input);
  function back() {
    if (input) {
      if (busy) close();
      else review(undefined);
    } else if (selected) choose(undefined);
    else close();
  }
  function reset() {
    config.setMode("demo");
    config.setLogin("");
  }
  async function submit() {
    await load(input);
    review(undefined);
  }
  const status = !live ? "Disconnected." : busy ? "Reading library…" : error;
  return (
    <dialog
      className={input ? "confirm app-consent" : "app-library"}
      ref={dialog}
      aria-labelledby={title}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          if (!e.repeat) back();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (e.cancelable) back();
        else close();
      }}
    >
      {input && app ? (
        <Consent {...{ app, input, title, busy, submit, back }} />
      ) : (
        <>
          <LibraryHeading {...{ app, title, back, close }} busy={!live || busy} refresh={() => load()} />
          <div className="app-body" key={selected}>
            <div role="status" className={error ? "fail-fact" : undefined}>
              {status}
            </div>
            {app ? (
              <Details {...{ app, config, open, review }} disabled={!!status} />
            ) : (
              <Browse
                apps={apps}
                choose={(id) => {
                  reset();
                  choose(id);
                }}
              />
            )}
          </div>
        </>
      )}
    </dialog>
  );
}

export function AppLibraryButton({ open }: { open: Open }) {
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
