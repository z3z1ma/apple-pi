import { AppSettingsButton } from "./app-workers.tsx";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { validateApp } from "../apps/validate.ts";
import * as api from "./api.ts";
import { localOwner, session } from "./identity.ts";
import { ViewComparison } from "./view-comparison.tsx";
import { useViewTrust } from "./view-trust.ts";
import { fileName, isHtml, short } from "./views/file-facts.ts";
import "./view-permission.css";

type Access = {
  app: api.App | api.HostState["views"][number];
  path: string;
  revision: string;
  file: api.TaskFile | undefined;
  maker: string | undefined;
  home: { agent: string | null; task: api.TaskInfo | null };
  state: api.HostState | undefined;
  tabs: ReactNode;
  granted: boolean;
  verified: boolean;
  paused: boolean;
  unavailable: boolean;
  pause: () => void;
  refresh: () => void;
  retry: () => void;
};
type Trust = ReturnType<typeof useViewTrust>;

function usePermissionChange({ access, trust, manage }: { access: Access; trust: Trust; manage: boolean }) {
  const { path, revision, granted, pause, refresh } = access;
  const id = useId();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const trusted = manage && !!trust.current;
  async function remember() {
    setBusy(true);
    setError("");
    try {
      await (trusted ? trust.forget() : trust.save(granted));
      document.getElementById(id)?.hidePopover();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function change() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    pause();
    try {
      const result = await api.operation("record", {
        from: "human",
        relation: granted ? "revokes-acts" : "allows-acts",
        to: `file:${path}@${revision}`,
      });
      if (!result) {
        setError("Permission not confirmed. Check the host record.");
        return;
      }
      if (trusted) await trust.save(!granted);
      document.getElementById(id)?.hidePopover();
    } catch {
      setError("No confirmation. Check the host record before trying again.");
    } finally {
      lock.current = false;
      setBusy(false);
      refresh();
    }
  }
  return { id, busy, trusted, remember, change, error };
}
function TrustOption({
  trusted,
  busy,
  verified,
  remember,
}: {
  trusted: boolean;
  busy: boolean;
  verified: boolean;
  remember: () => void;
}) {
  return (
    <>
      <p>
        {trusted
          ? "This revision opens automatically for your account on this host. Forgetting trust stops automatic opening, not direct actions."
          : "Trust this revision to skip review for your account on this host. Owner commands can change files on open."}
      </p>
      <button type="button" className="btn small" disabled={busy || (!trusted && !verified)} onClick={remember}>
        {trusted ? "Forget trust" : "Trust this revision"}
      </button>
    </>
  );
}
function ActionNotice({ granted }: { granted: boolean }) {
  return (
    <>
      <p>
        {granted ? (
          "This revision can act as you without stopping in the composer. Revoking won’t undo earlier actions."
        ) : (
          <>
            Allow this revision to act as <strong>{session()?.person.name ?? "you"}</strong>, including sending
            messages, without composer review?
          </>
        )}
      </p>
      <p>This choice applies to your account on this host. Owner commands run separately.</p>
    </>
  );
}
function actionLabel(access: Access) {
  if (!access.verified) return "Unverified";
  return access.granted ? "Act as me" : "Review in composer";
}
function verifiedRevision({ verified, paused, file, revision }: Access) {
  return verified && !paused && file?.revision === revision;
}
function DirectControl(props: { access: Access; trust: Trust; manage: boolean }) {
  const { access, trust, manage } = props;
  const { path, revision, granted, verified } = access;
  const { id, busy, trusted, remember, change, error } = usePermissionChange(props);
  const disabled = busy || !verified;
  return (
    <>
      <button
        className="btn small view-direct"
        type="button"
        aria-pressed={verified ? granted : "mixed"}
        disabled={busy}
        popoverTarget={id}
        title={`Review permissions · ${actionLabel(access)} · ${short(revision)}`}
      >
        {trusted ? "Trusted" : "Permissions"} <span>{actionLabel(access)}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" />
        </svg>
      </button>
      <div id={id} popover="auto" className="view-info-layer view-consent" role="dialog" aria-label="App permissions">
        <strong>
          {fileName(path)} · {short(revision)}
        </strong>
        {manage && trust.available && <TrustOption {...{ trusted, busy, verified, remember }} />}
        <ActionNotice granted={granted} />
        {error && <p role="alert">{error}</p>}
        <div>
          <button type="button" className="btn small" popoverTarget={id} popoverTargetAction="hide">
            Cancel
          </button>
          <button type="button" disabled={disabled} className="btn small" onClick={change}>
            {granted ? "Revoke permission" : "Allow direct actions"}
          </button>
        </div>
      </div>
    </>
  );
}

function commandSources(file: api.TaskFile | undefined, html: boolean) {
  if (!file?.ok || html) return [];
  const checked = validateApp(file.text);
  if (!checked.ok) return [];
  return Object.entries(checked.spec.data ?? {}).filter(([, source]) => "run" in source);
}

function ChangeNotice({ trust, verified }: { trust: Trust; verified: boolean }) {
  if (trust.unavailable)
    return (
      <p role="alert">
        Couldn’t check saved trust.{" "}
        <button type="button" className="link" onClick={trust.retry}>
          Retry
        </button>
      </p>
    );
  if (!trust.prior) return null;
  if (!trust.current) return <strong>The source or owner changed. Review before opening.</strong>;
  return verified && <strong>Check the action setting before opening.</strong>;
}
function ActionStatus({ access, children }: { access: Access; children: ReactNode }) {
  const { granted, verified, unavailable } = access;
  return (
    <div className="review-permission">
      {children}
      {granted && verified && <strong>Direct actions bypass the composer.</strong>}
      {!verified && <span>{unavailable ? "Cannot verify direct actions." : "Checking direct actions…"}</span>}
    </div>
  );
}
function ReviewActions({
  access,
  trust,
  permission,
  open,
}: {
  access: Access;
  trust: Trust;
  permission: ReactNode;
  open: () => void;
}) {
  const { revision, file, granted } = access;
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  async function remember() {
    setSaving(true);
    try {
      await trust.save(granted);
      open();
    } catch (e) {
      setFailure((e as Error).message);
      setSaving(false);
    }
  }
  const current = revision === file?.revision;
  const ready = verifiedRevision(access) && !saving;
  return (
    <>
      <ActionStatus access={access}>{permission}</ActionStatus>
      {trust.available && (
        <p>
          Trust skips this screen on your devices for this revision and action setting. It doesn’t freeze external files
          or commands.
        </p>
      )}
      {failure && <p role="alert">Trust not confirmed. {failure}</p>}
      {!current && <p role="alert">This file changed while loading. Waiting for the latest revision.</p>}
      <div className="review-permission">
        <button type="button" className="btn" disabled={!ready} onClick={open}>
          Open once
        </button>
        {trust.available && (
          <button type="button" className="btn primary" disabled={!ready} onClick={remember}>
            {saving ? "Saving…" : "Trust & open"}
          </button>
        )}
      </div>
    </>
  );
}

function SourceReview({
  access,
  trust,
  commands,
  permission,
  open,
}: {
  access: Access;
  trust: Trust;
  commands: ReturnType<typeof commandSources>;
  permission: ReactNode;
  open: () => void;
}) {
  const { path, file, maker, tabs, verified } = access;
  if (!file) return null;
  const html = isHtml(path);
  return (
    <div className="view-page app-page">
      {tabs && <header className="view-line">{tabs}</header>}
      <div className="view-check-wrap">
        <section className="view-check">
          <div className="label">
            {html ? "HTML app" : "Command sources"} · {short(file.revision)}
          </div>
          <h2>{fileName(path)}</h2>
          <code>{path}</code>
          <ChangeNotice trust={trust} verified={verified} />
          <p>
            Opening this app lets it act as <strong>{maker ?? "the workspace"}</strong> without asking you. It can read
            workspace data, run commands, change files and start billable agents.
            {access.app.worker &&
              (localOwner()
                ? " Manage background work separately in App settings."
                : " Background work requires separate permission.")}
          </p>
          {commands.map(([name, source]) => (
            <div key={name}>
              <strong>{name}</strong>
              <pre>{JSON.stringify(source, null, 2)}</pre>
            </div>
          ))}
          <details>
            <summary>Review source</summary>
            <pre>{file.text}</pre>
          </details>
          <div className="review-permission">
            <ViewComparison path={path} file={file} home={access.home} state={access.state} />
          </div>
          <ReviewActions {...{ access, trust, permission, open }} />
        </section>
      </div>
    </div>
  );
}

function Permission({ access, trust, manage }: { access: Access; trust: Trust; manage: boolean }) {
  return (
    <>
      <DirectControl access={access} trust={trust} manage={manage} />
      {access.unavailable && (
        <button type="button" className="btn small" onClick={access.retry}>
          Retry permission check
        </button>
      )}
    </>
  );
}

// Decide once per mount. A changed grant or a trust edit in a second tab must never start
// code behind a review in progress, or remount a running page and repeat its commands.
function useAdmission(access: Access, trust: Trust, ready: boolean) {
  const [decision, setDecision] = useState<"open" | "review">();
  useEffect(() => {
    if (decision || !access.file || trust.pending) return;
    if (access.unavailable || !trust.current || access.file.revision !== access.revision) setDecision("review");
    else if (ready) setDecision(Boolean(trust.current.direct) === access.granted ? "open" : "review");
  }, [decision, access.file, access.revision, access.unavailable, trust.pending, trust.current, ready, access.granted]);
  const pending = !decision;
  return { opened: decision === "open", pending, open: () => setDecision("open") };
}
function needsControl(access: Access, guarded: boolean) {
  const { file, granted, revision } = access;
  return file?.ok && file.revision === revision && (guarded || granted || /propose/.test(file.text));
}
function requiresReview(file: api.TaskFile | undefined, html: boolean, count: number) {
  return !!file?.ok && (html || count > 0);
}
export function useSourceReview(access: Access) {
  const { path, revision, home, state, file, granted } = access;
  const trust = useViewTrust(state, path, revision, home.agent, home.task);
  const html = isHtml(path);
  const commands = useMemo(() => commandSources(file, html), [file, html]);
  const guarded = requiresReview(file, html, commands.length);
  const ready = verifiedRevision(access);
  const { opened, pending, open } = useAdmission(access, trust, ready);
  const permission = needsControl(access, guarded) && (
    <Permission access={access} trust={trust} manage={guarded && opened} />
  );
  const direct = ready && granted;
  const reviewing = guarded && !opened;
  const settings = file?.ok && file.revision === revision && (
    <AppSettingsButton review={reviewing} app={access.app} task={home.task} />
  );
  if (!reviewing) return { permission, settings, direct, review: null };
  const review = pending ? (
    <div className="view-page app-page empty" role="status">
      Checking permissions…
    </div>
  ) : (
    <SourceReview
      {...{ access, trust, commands, open }}
      permission={
        <>
          {settings}
          {permission}
        </>
      }
    />
  );
  return { permission, settings, direct, review };
}
