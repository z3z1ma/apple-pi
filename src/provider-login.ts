import { randomUUID } from "node:crypto";
import type { AuthInteraction, Provider } from "@earendil-works/pi-ai";
import { CredentialSynchronizationError, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import { loginAction, type LoginAction, type LoginState, type ProviderOption } from "./core/provider-login.ts";
import { refuse } from "./server-http.ts";

function methods({ id, auth }: Provider) {
  const options: ProviderOption["methods"] = [];
  // Claude Code owns this extension's credentials, not Pi's generic API-key fallback.
  if (id === "claude-bridge") return options;
  if (auth.oauth) options.push({ type: "oauth", label: auth.oauth.loginLabel ?? `Sign in with ${auth.oauth.name}` });
  if (auth.apiKey?.login) options.push({ type: "api_key", label: "Use API key" });
  return options;
}

// Only UI notifications and the current prompt cross HTTP. In particular neither the
// credential returned by Pi nor SDK errors (which may contain it) are response data.
function interaction() {
  const controller = new AbortController();
  const state: LoginState = { id: randomUUID(), status: "pending", events: [], step: 0 };
  let answer: ((value: string) => void) | undefined;
  const callbacks: AuthInteraction = {
    signal: controller.signal,
    notify(event) {
      if (event.type === "progress" && state.events.at(-1)?.type === "progress") state.events.pop();
      state.events.push(event);
    },
    prompt({ signal, ...prompt }) {
      const abort = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      return new Promise<string>((resolve, reject) => {
        abort.throwIfAborted();
        state.step++;
        state.prompt = prompt;
        const clear = () => {
          delete state.prompt;
          answer = undefined;
          abort.removeEventListener("abort", cancel);
        };
        function cancel() {
          clear();
          reject(abort.reason);
        }
        // A loopback callback may win while the browser still shows manual entry.
        abort.addEventListener("abort", cancel, { once: true });
        answer = (value) => {
          clear();
          resolve(value);
        };
      });
    },
  };
  function submit(step: number, input: string) {
    const prompt = state.prompt;
    if (step !== state.step || !prompt || !answer) return refuse(409, "This login prompt has expired.");
    const value = input.trim();
    if (prompt.type === "select" && !prompt.options.some((option) => option.id === value))
      return refuse(400, "Choose a listed option.");
    // Pi can interpret !commands in stored keys. This UI is for literal values only.
    if (value.startsWith("!") || (prompt.type === "secret" && !value)) return refuse(400, "Enter a literal value.");
    answer(value);
  }
  function finish(status: LoginState["status"]) {
    state.status = status;
    state.events = [];
    controller.abort();
  }
  return { state, callbacks, submit, finish };
}

type Start = Extract<LoginAction, { action: "start" }>;

export function providerLogin(runtime: ModelRuntime, getDeviceId: () => string, refresh: () => Promise<void>) {
  // One flow at a time: OAuth callback ports and the Pi credential store are shared.
  let current: { owner: string; flow: ReturnType<typeof interaction>; timer: NodeJS.Timeout } | undefined;
  function cancel() {
    if (!current) return;
    clearTimeout(current.timer);
    current.flow.finish("failed");
    current = undefined;
  }
  async function list(): Promise<ProviderOption[]> {
    try {
      const saved = new Map((await runtime.listCredentials()).map((c) => [c.providerId, c.type]));
      const providers: Promise<ProviderOption>[] = [];
      for (const provider of runtime.getProviders()) {
        const choices = methods(provider);
        if (!choices.length) continue;
        const { id, name } = provider;
        const stored = saved.get(id);
        providers.push(
          runtime.checkAuth(id).then((auth) => ({
            id,
            name,
            methods: choices,
            configured: auth !== undefined,
            ...(stored && { stored }),
          })),
        );
      }
      return (await Promise.all(providers)).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return refuse(500, "Could not read Pi provider settings.");
    }
  }
  async function run(flow: ReturnType<typeof interaction>, { provider, method }: Start) {
    try {
      await runtime.login(provider, method, flow.callbacks, { getDeviceId });
    } catch (error) {
      flow.finish(error instanceof CredentialSynchronizationError ? "sync_error" : "failed");
      return;
    }
    try {
      await refresh();
      flow.finish("complete");
    } catch {
      flow.finish("sync_error");
    }
  }
  function start(owner: string, action: Start) {
    const provider = runtime.getProvider(action.provider);
    if (!provider || !methods(provider).some((m) => m.type === action.method))
      return refuse(400, "Unsupported login method.");
    if (current?.flow.state.status === "pending" && current.owner !== owner)
      return refuse(409, "Another login is in progress.");
    cancel();
    const flow = interaction();
    current = { owner, flow, timer: setTimeout(cancel, 10 * 60_000).unref() };
    void run(flow, action);
    return flow.state;
  }
  function request(owner: string, body: unknown) {
    const action = loginAction.safeParse(body).data;
    if (!action) return refuse(400, "Invalid login request.");
    if (action.action === "start") return start(owner, action);
    if (!current || current.owner !== owner || current.flow.state.id !== action.id)
      return refuse(404, "Login not found or expired.");
    const { flow } = current;
    if (action.action === "answer") flow.submit(action.step, action.value);
    if (action.action === "cancel") cancel();
    return flow.state;
  }
  return { request, list, cancel };
}
