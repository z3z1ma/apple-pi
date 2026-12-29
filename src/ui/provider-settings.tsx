import type { AuthEvent, AuthPrompt } from "@earendil-works/pi-ai";
import { type RefObject, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { LoginAction, LoginState, ProviderOption } from "../core/provider-login.ts";
import { networkPeer, remoteSignInNotice } from "./network-scope.ts";
import { connectionOwner } from "./identity.ts";
import { ModelDefaults } from "./model-defaults.tsx";
import { providerLogin, providers } from "./api.ts";
import "./provider-settings.css";

function LoginLink({ url, label }: { url: string; label?: string | undefined }) {
  const link = URL.parse(url);
  if (link?.protocol !== "https:") return <span>Sign-in link unavailable (HTTPS required).</span>;
  return (
    <a className="link" href={link.href} target="_blank" rel="noopener noreferrer">
      {label || `Open ${link.host}`} <span className="provider-tab">(new tab)</span>
    </a>
  );
}

function LoginEvent({ event }: { event: AuthEvent }) {
  switch (event.type) {
    case "info":
      return (
        <>
          <p>{event.message}</p>
          {event.links?.map((link) => (
            <LoginLink key={link.url} {...link} />
          ))}
        </>
      );
    case "auth_url":
      return (
        <>
          <LoginLink url={event.url} />
          {event.instructions && <p>{event.instructions}</p>}
        </>
      );
    case "device_code":
      return (
        <p>
          <LoginLink url={event.verificationUri} /> and enter code <strong>{event.userCode}</strong>.
        </p>
      );
    case "progress":
      return <p>{event.message}</p>;
  }
}

function LoginField({ prompt }: { prompt: AuthPrompt }) {
  return (
    <label>
      <span id="provider-prompt">{prompt.message}</span>
      {prompt.type === "select" ? (
        <select aria-labelledby="provider-prompt" name="answer">
          {prompt.options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
              {option.description && ` — ${option.description}`}
            </option>
          ))}
        </select>
      ) : (
        <input
          name="answer"
          type={prompt.type === "text" ? "text" : "password"}
          placeholder={prompt.placeholder}
          autoComplete={prompt.type === "text" ? "off" : "new-password"}
          spellCheck={false}
          autoCapitalize="none"
          required={prompt.type !== "text"}
          pattern={prompt.type === "secret" ? "(?!\\s*!).*\\S.*" : undefined}
          title={prompt.type === "secret" ? "Enter a key, not a command starting with !." : undefined}
        />
      )}
    </label>
  );
}

function cancelLogin(id: string) {
  void providerLogin({ action: "cancel", id }).catch(() => {});
}

function credentialSaved(status: LoginState["status"]) {
  return status === "complete" || status === "sync_error";
}

function useLogin(saved: () => void) {
  const [state, setState] = useState<LoginState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const current = useRef(0);
  const pending = useRef<string | undefined>(undefined);
  function stop() {
    current.current++;
    if (pending.current) cancelLogin(pending.current);
    pending.current = undefined;
  }
  useEffect(() => stop, []);

  async function send(action: LoginAction) {
    // An answer supersedes an in-flight poll. A late start still needs cancelling.
    const request = ++current.current;
    if (action.action !== "poll") setBusy(true);
    setError(undefined);
    try {
      const next = await providerLogin(action);
      if (current.current !== request) {
        if (action.action === "start" && next.status === "pending") cancelLogin(next.id);
        return;
      }
      pending.current = next.status === "pending" ? next.id : undefined;
      if (credentialSaved(next.status)) saved();
      setState(next);
      setBusy(false);
    } catch (reason) {
      if (current.current !== request) return;
      cancel();
      setError(reason instanceof Error ? reason.message : "Sign-in unavailable. Try again.");
    }
  }
  function cancel() {
    stop();
    setState(undefined);
    setBusy(false);
  }
  useEffect(() => {
    if (busy || state?.status !== "pending") return;
    // The browser callback can resolve even while a manual prompt is visible.
    const timer = setTimeout(() => send({ action: "poll", id: state.id }), 800);
    return () => clearTimeout(timer);
  }, [busy, state]);
  return { state, busy, error, send, cancel };
}

function LoginForm({ state, busy, send, cancel }: ReturnType<typeof useLogin>) {
  return (
    <form
      className="provider-flow"
      aria-label="Provider sign-in"
      tabIndex={-1}
      onSubmit={(event) => {
        event.preventDefault();
        if (!state?.prompt || busy) return;
        const value = String(new FormData(event.currentTarget).get("answer"));
        if (state.prompt.type === "secret") event.currentTarget.reset();
        void send({ action: "answer", id: state.id, step: state.step, value });
      }}
    >
      <p className="provider-note">{remoteSignInNotice} Keep Settings open until sign-in finishes.</p>
      <div className="provider-flow provider-events" role="status" aria-atomic="false">
        {state?.events.map((event, index) => (
          <LoginEvent key={index} event={event} />
        ))}
        {!state?.prompt && <p>Waiting for sign-in…</p>}
      </div>
      {state?.prompt && <LoginField key={state.step} prompt={state.prompt} />}
      <div className="provider-actions">
        {state?.prompt && (
          <button className="btn primary" disabled={busy} type="submit">
            {busy ? "Submitting…" : "Continue"}
          </button>
        )}
        <button type="button" className="btn" onClick={cancel}>
          Cancel sign-in
        </button>
      </div>
    </form>
  );
}

type Departure = { kind: "close" | "switch"; proceed: () => void };
export type SignInGuard = RefObject<((departure: Departure) => void) | null>;
type GuardProps = { guard: SignInGuard };

// Lives only as long as the active sign-in. A successful callback while the
// question is open dismisses the question, not the success message.
function SignInExit({ guard, name }: GuardProps & { name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [departure, setDeparture] = useState<Departure>();
  useImperativeHandle(guard, () => setDeparture, []);
  useLayoutEffect(() => {
    if (!departure) return;
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, [departure]);
  if (!departure) return null;
  const closing = departure.kind === "close";
  return (
    <dialog
      className="confirm provider-exit"
      ref={dialog}
      aria-labelledby="provider-exit-title"
      aria-describedby="provider-exit-detail"
      onClose={(event) => {
        // A second Escape may already have opened a fresh confirmation.
        if (!event.currentTarget.open) setDeparture(undefined);
      }}
    >
      <div className="form">
        <h2 id="provider-exit-title">Cancel sign-in to {name}?</h2>
        <p id="provider-exit-detail">
          {closing ? "Closing Settings" : "Changing providers"} will request cancellation. If you already submitted
          credentials, check the provider status before trying again.
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Keep signing in
          </button>
          <button
            type="button"
            className="btn primary stop"
            onClick={() => {
              dialog.current?.close();
              departure.proceed();
            }}
          >
            {closing ? "Cancel and close" : "Cancel and switch"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function ProviderLogin({ provider, saved, guard }: GuardProps & { provider: ProviderOption; saved: () => void }) {
  const login = useLogin(saved);
  const section = useRef<HTMLDivElement>(null);
  const methodUsed = useRef<string | undefined>(undefined);
  const status = login.state?.status;
  const active = login.busy || status === "pending";
  const promptStep = login.state?.prompt ? login.state.step : undefined;
  useEffect(() => {
    const panel = section.current;
    if (!panel) return;
    if (!methodUsed.current) {
      panel.scrollIntoView({ block: "nearest" });
      return;
    }
    // A callback may arrive after the user has moved to another setting.
    if (document.activeElement !== document.body && !panel.contains(document.activeElement)) return;
    const target = active
      ? (panel.querySelector<HTMLElement>('[name="answer"]') ?? panel.querySelector("form"))
      : (panel.querySelector<HTMLElement>(".provider-result") ??
        panel.querySelector<HTMLElement>(`[data-method="${methodUsed.current}"]`));
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [active, promptStep, status, login.error]);
  return (
    <div className="provider-flow provider-login" ref={section}>
      {active ? (
        <>
          <LoginForm {...login} />
          <SignInExit guard={guard} name={provider.name} />
        </>
      ) : (
        <>
          {login.error && (
            <p className="provider-result" tabIndex={-1} role="alert">
              {login.error}
            </p>
          )}
          {status === "failed" && (
            <p className="provider-result" tabIndex={-1} role="alert">
              Sign-in failed. Check your credentials and try again.
            </p>
          )}
          {status === "complete" && (
            <p className="provider-result" tabIndex={-1} role="status">
              Credential saved for {provider.name}.
            </p>
          )}
          {status === "sync_error" && (
            <p className="provider-result" tabIndex={-1} role="alert">
              Credential saved, but models could not refresh. Restart Apple Pi to try again.
            </p>
          )}
          <p className="provider-note">
            {remoteSignInNotice} Credentials are shared with Pi. Signing in replaces any saved credential for{" "}
            {provider.name}.
          </p>
          <div className="provider-actions provider-methods" role="group" aria-label={`Sign in to ${provider.name}`}>
            {provider.methods.map((method) => (
              <button
                key={method.type}
                className="btn"
                type="button"
                data-method={method.type}
                onClick={() => {
                  methodUsed.current = method.type;
                  void login.send({ action: "start", provider: provider.id, method: method.type });
                }}
              >
                {method.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function providerStatus(option: ProviderOption) {
  if (option.stored) return option.stored === "oauth" ? " · OAuth saved" : " · API key saved";
  return option.configured ? " · Configured" : "";
}

function ProviderGroup({ label, options }: { label: string; options: ProviderOption[] }) {
  if (!options.length) return null;
  return (
    <optgroup label={label}>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.name}
          {providerStatus(option)}
        </option>
      ))}
    </optgroup>
  );
}

type ProviderProps = GuardProps & { modelRevision: number };
export function ProviderSettings(props: ProviderProps) {
  return connectionOwner() ? <ProviderPicker {...props} /> : null;
}

function ProviderPicker({ guard, modelRevision }: ProviderProps) {
  const [options, setOptions] = useState<ProviderOption[] | null>();
  const [id, setId] = useState("");
  function select(next: string) {
    if (guard.current) guard.current({ kind: "switch", proceed: () => setId(next) });
    else setId(next);
  }
  function load() {
    providers().then(setOptions, () => setOptions((previous) => previous ?? null));
  }
  useEffect(load, []);
  const choices = options ?? [];
  const selected = choices.find((option) => option.id === id);
  const configured = choices.filter((option) => option.configured);
  const available = choices.filter((option) => !option.configured);
  return (
    <section id="provider-settings" className="provider-settings" aria-labelledby="providers-heading">
      <div className="provider-heading">
        <h3 id="providers-heading">Models & providers</h3>
        {!!options?.length && (
          <span>
            {configured.length} of {options.length} configured
          </span>
        )}
      </div>
      <ModelDefaults revision={modelRevision} />
      {options === null ? (
        <p role="alert">
          Could not load providers.{networkPeer && ` Check the connection and make sure ${networkPeer} is up to date.`}{" "}
          <button type="button" className="link" onClick={load}>
            Retry
          </button>
        </p>
      ) : options?.length ? (
        <>
          <label>
            <span id="provider-label">Provider</span>
            <select aria-labelledby="provider-label" value={id} onChange={(event) => select(event.target.value)}>
              <option value="">Choose a provider…</option>
              <ProviderGroup label="Configured" options={configured} />
              <ProviderGroup label="Not configured" options={available} />
            </select>
          </label>
          {selected && <ProviderLogin key={id} provider={selected} saved={load} guard={guard} />}
        </>
      ) : (
        <p role="status">{options === undefined ? "Loading providers…" : "No providers available."}</p>
      )}
    </section>
  );
}
