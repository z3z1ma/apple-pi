import type { AuthEvent, AuthPrompt } from "@earendil-works/pi-ai";
import { useEffect, useRef, useState } from "react";
import type { LoginAction, LoginState, ProviderOption } from "../core/provider-login.ts";
import { session } from "./identity.ts";
import { networkPeer } from "./network-scope.ts";
import { providerLogin, providers } from "./api.ts";

function LoginLink({ url, label }: { url: string; label?: string | undefined }) {
  const link = URL.parse(url);
  if (link?.protocol !== "https:") return <span>Sign-in link unavailable (HTTPS required).</span>;
  return (
    <a className="link" href={link.href} target="_blank" rel="noopener noreferrer">
      {label || `Open ${link.host}`}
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
        <select aria-labelledby="provider-prompt" name="answer" autoFocus>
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
          autoFocus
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
      onSubmit={(event) => {
        event.preventDefault();
        if (!state?.prompt || busy) return;
        const value = String(new FormData(event.currentTarget).get("answer"));
        void send({ action: "answer", id: state.id, step: state.step, value });
      }}
    >
      <div className="provider-flow" role="status">
        {state?.events.map((event, index) => (
          <LoginEvent key={index} event={event} />
        ))}
        {!state?.prompt && <p>Waiting for sign-in…</p>}
      </div>
      {state?.prompt && <LoginField key={state.step} prompt={state.prompt} />}
      <div className="provider-actions">
        {state?.prompt && (
          <button className="btn primary" disabled={busy} type="submit">
            Continue
          </button>
        )}
        <button type="button" className="btn" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ProviderLogin({ provider, saved }: { provider: ProviderOption; saved: () => void }) {
  const login = useLogin(saved);
  const section = useRef<HTMLDivElement>(null);
  const status = login.state?.status;
  useEffect(() => {
    section.current?.scrollIntoView({ block: "nearest" });
  }, [status, login.state?.step, login.state?.events.length, login.error]);
  return (
    <div className="provider-flow" ref={section}>
      {login.busy || status === "pending" ? (
        <LoginForm {...login} />
      ) : (
        <>
          {login.error && <p role="alert">{login.error}</p>}
          {status === "failed" && <p role="alert">Sign-in failed. Check your credentials and try again.</p>}
          {status === "complete" && <p role="status">Credential saved for {provider.name}.</p>}
          {status === "sync_error" && (
            <p role="alert">Credential saved, but models could not refresh. Restart Apple Pi to try again.</p>
          )}
          <p>Credentials are shared with Pi. Signing in replaces any saved credential for {provider.name}.</p>
          <div className="provider-actions">
            {provider.methods.map((method) => (
              <button
                key={method.type}
                className="btn"
                type="button"
                onClick={() => login.send({ action: "start", provider: provider.id, method: method.type })}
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

export function ProviderSettings() {
  if (networkPeer || session()?.person.role !== "owner") return null;
  return <ProviderPicker />;
}

function ProviderPicker() {
  const [options, setOptions] = useState<ProviderOption[] | null>();
  const [id, setId] = useState("");
  function load() {
    providers().then(setOptions, () => setOptions((previous) => previous ?? null));
  }
  useEffect(load, []);
  const selected = options?.find((option) => option.id === id);
  return (
    <section className="provider-settings">
      <h3 className="label">Model providers</h3>
      {options === null ? (
        <p role="alert">
          Could not load providers.{" "}
          <button type="button" className="link" onClick={load}>
            Retry
          </button>
        </p>
      ) : options?.length ? (
        <>
          <label>
            <span id="provider-label">Provider</span>
            <select aria-labelledby="provider-label" value={id} onChange={(event) => setId(event.target.value)}>
              <option value="">Choose a provider…</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                  {providerStatus(option)}
                </option>
              ))}
            </select>
          </label>
          {selected && <ProviderLogin key={id} provider={selected} saved={load} />}
        </>
      ) : (
        <p role="status">{options === undefined ? "Loading providers…" : "No providers available."}</p>
      )}
    </section>
  );
}
