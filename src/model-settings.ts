import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Api, Model } from "@earendil-works/pi-ai";
import { resolveModelScopeWithDiagnostics, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import { EFFORTS } from "./parameters.ts";
import { refuse } from "./server-http.ts";
import type { ModelSettings } from "./browser-contract.ts";

const preferences = z.strictObject({
  model: z.string().min(1),
  effort: z.enum(EFFORTS),
  allowed: z.array(z.string().min(1)),
});
const update = preferences.extend({ revision: z.int() });
export const modelId = (model: Model<Api>) => `${model.provider}/${model.id}`;
export const piAgentDir = join(homedir(), ".pi", "agent");
const settingsFile = join(piAgentDir, "settings.json");

function readSettings(): Record<string, unknown> {
  if (!existsSync(settingsFile)) return {};
  try {
    const value = JSON.parse(readFileSync(settingsFile, "utf8").replace(/^\uFEFF/, ""));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // JSON parser diagnostics can contain unrelated private settings.
  }
  return refuse(400, "Cannot read ~/.pi/agent/settings.json. Repair it before saving model settings.");
}

export function readModelSettings() {
  const { defaultProvider, defaultModel, defaultThinkingLevel, enabledModels } = readSettings();
  const model =
    typeof defaultProvider === "string" && defaultProvider && typeof defaultModel === "string" && defaultModel
      ? `${defaultProvider}/${defaultModel}`
      : undefined;
  const effort = EFFORTS.find((e) => e === defaultThinkingLevel);
  const patterns = z.array(z.string()).safeParse(enabledModels).data ?? [];
  return { model, effort, patterns };
}

// Pi uses proper-lockfile with realpath:false. Take the same exclusive directory
// lock while merging the latest contents. Replace atomically, preserving symlinks.
function writeSettings(selected: Model<Api>, effort: string, allowed: string[] | undefined) {
  mkdirSync(piAgentDir, { recursive: true, mode: 0o700 });
  const lock = `${settingsFile}.lock`;
  try {
    mkdirSync(lock);
  } catch {
    return refuse(409, "Cannot lock Pi settings. Check permissions or retry after Pi finishes saving.");
  }
  try {
    const value = readSettings();
    value.defaultProvider = selected.provider;
    value.defaultModel = selected.id;
    value.defaultThinkingLevel = effort;
    if (allowed) value.enabledModels = allowed.length ? allowed : undefined;
    replace(
      existsSync(settingsFile) ? realpathSync(settingsFile) : settingsFile,
      JSON.stringify(value, null, 2) + "\n",
    );
  } finally {
    rmdirSync(lock);
  }
}

// Pi also accepts model patterns and thinking suffixes. Preserve the originals
// on disk unless the owner explicitly edits the selection.
export async function allowedModels(runtime: ModelRuntime, patterns: string[]) {
  if (!patterns.length) return [];
  const { scopedModels, diagnostics } = await resolveModelScopeWithDiagnostics(patterns, runtime);
  const missing = diagnostics.filter((d) => d.code === "no-match").map((d) => d.pattern);
  return [...new Set([...scopedModels.map(({ model }) => modelId(model)), ...missing])];
}

function replace(path: string, value: string) {
  const temporary = `${path}.${randomUUID()}`;
  try {
    writeFileSync(temporary, value, { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export async function availableModels(runtime: ModelRuntime) {
  // The aggregate snapshot can be stale immediately after native provider registration.
  return (await Promise.all(runtime.getProviders().map((provider) => runtime.getAvailable(provider.id)))).flat();
}

export function modelCatalog(stateDir: string, available: Model<Api>[], allowed: string[]) {
  const modelsFile = join(stateDir, "models.tsv");
  const ids = new Set(allowed);
  const usable = ids.size ? available.filter((m) => ids.has(modelId(m))) : available;
  const models = usable.map((m) => ({
    model: modelId(m),
    context_window: m.contextWindow,
    input_price: m.cost?.input ?? null,
    output_price: m.cost?.output ?? null,
  }));
  const rows = models.map((m) => [m.model, m.context_window, m.input_price ?? "", m.output_price ?? ""].join("\t"));
  const publish = () =>
    replace(modelsFile, ["model\tcontext_window\tinput_price\toutput_price", ...rows, ""].join("\n"));
  return { modelsFile, available, allowed, usable, models, publish };
}

export function saveModelSettings(
  stateDir: string,
  current: ModelSettings,
  catalog: ReturnType<typeof modelCatalog>,
  body: unknown,
) {
  const next = update.safeParse(body).data;
  if (!next) return refuse(400, "Invalid model settings.");
  if (next.revision !== current.revision) return refuse(409, "Model settings changed. Reopen Settings to try again.");
  const known = new Set([...current.models, ...current.allowed]);
  const { model, effort } = next;
  const allowed = [...new Set(next.allowed)];
  if (!allowed.every((id) => known.has(id))) return refuse(400, "Unknown model in allowed models.");
  const refreshed = modelCatalog(stateDir, catalog.available, allowed);
  const selected = refreshed.usable.find((m) => modelId(m) === model);
  if (!selected) return refuse(400, "Choose an available default model included in the allowed models.");
  refreshed.publish();
  try {
    writeSettings(selected, effort, JSON.stringify(allowed) === JSON.stringify(current.allowed) ? undefined : allowed);
  } catch (error) {
    catalog.publish();
    throw error;
  }
  return { catalog: refreshed, selected, effort };
}
