import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { Type, type Static } from "typebox";
import { killRunning } from "./shell.ts";
import { packageRoot } from "./layout.ts";

const names = Type.Array(Type.String(), { minItems: 1 });
const strict = { additionalProperties: false };

const tlc = Type.Object(
  {
    config: Type.Optional(Type.String()),
    simulate: Type.Optional(
      Type.Object(
        { traces: Type.Integer({ minimum: 1 }), depth: Type.Integer({ minimum: 1 }) },
        { ...strict, description: "Random simulation instead of exhaustive search." },
      ),
    ),
    checkDeadlock: Type.Optional(Type.Boolean()),
    workers: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  strict,
);

const apalache = Type.Object(
  {
    length: Type.Optional(
      Type.Integer({ minimum: 0, description: "Bounded check of executions up to this many steps." }),
    ),
    invariant: Type.Optional(
      Type.String({ description: "Inductive check of this invariant, and that it implies each of inv." }),
    ),
    inv: Type.Optional(names),
    temporal: Type.Optional(names),
    checkDeadlock: Type.Optional(Type.Boolean()),
    config: Type.Optional(Type.String()),
    cinit: Type.Optional(Type.String()),
    init: Type.Optional(Type.String()),
    next: Type.Optional(Type.String()),
  },
  strict,
);

const alloy = Type.Object(
  { command: Type.Optional(Type.String({ description: "Name, wildcard or index; default: all commands." })) },
  strict,
);

const lean = Type.Object({ theorems: names }, strict);

const parameters = Type.Object(
  {
    path: Type.String(),
    engine: Type.Object(
      {
        tlc: Type.Optional(tlc),
        apalache: Type.Optional(apalache),
        alloy: Type.Optional(alloy),
        lean: Type.Optional(lean),
      },
      { ...strict, minProperties: 1, maxProperties: 1 },
    ),
    timeoutSeconds: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
  },
  strict,
);

type Params = Static<typeof parameters>;
type Run = { code: number | null; output: string; timedOut: boolean };

type Runner = ReturnType<typeof runner>;

// All engine processes of one call share the caller's environment, deadline and abort signal.
function runner(
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutSeconds: number | undefined,
  signal: AbortSignal | undefined,
) {
  const deadline = timeoutSeconds === undefined ? undefined : Date.now() + timeoutSeconds * 1000;
  return (command: string, args: string[], input?: string) =>
    new Promise<Run>((resolvePromise, reject) => {
      const child = spawn(command, args, {
        cwd,
        env,
        detached: process.platform !== "win32",
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let output = "";
      let timedOut = false;
      const kill = () => killRunning(child);
      const timer =
        deadline === undefined
          ? undefined
          : setTimeout(() => ((timedOut = true), kill()), Math.max(0, deadline - Date.now()));
      signal?.addEventListener("abort", kill, { once: true });
      child.stdout.on("data", (chunk) => (output += chunk));
      child.stderr.on("data", (chunk) => (output += chunk));
      child.once("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", kill);
        reject(error.code === "ENOENT" ? new Error(`${command} was not found on PATH.`) : error);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", kill);
        if (signal?.aborted) reject(new Error("aborted"));
        else resolvePromise({ code, output, timedOut });
      });
      child.stdin.end(input);
    });
}

// Engines installed by scripts/install-engines.sh are used unless the environment already names them.
export function useInstalledEngines() {
  const engines = join(packageRoot, ".engines");
  process.env.TLA2TOOLS_JAR ??= join(engines, "tla2tools.jar");
  process.env.ALLOY_JAR ??= join(engines, "org.alloytools.alloy.dist.jar");
  if (existsSync(join(engines, "elan"))) process.env.ELAN_HOME ??= join(engines, "elan");
  process.env.PATH = [join(engines, "apalache", "bin"), join(engines, "elan", "bin"), process.env.PATH].join(delimiter);
}

function requireEnv(variable: string, engine: string) {
  const value = process.env[variable];
  if (!value) throw new Error(`${engine} is not available: the ${variable} environment variable is not set.`);
  if (!existsSync(value))
    throw new Error(`${engine} is not available: ${variable} points to ${value}, which does not exist.`);
  return value;
}

const timeoutResult = (seconds: number | undefined, output: string) => ({
  verdict: "timeout",
  meaning: `The engine was stopped after ${seconds} seconds before it reported a verdict.`,
  output,
});

const errorResult = (output: string) => ({ verdict: "error", meaning: "The engine did not complete a check.", output });

const TLC_VIOLATIONS: Record<number, string> = {
  10: "assumption",
  11: "deadlock",
  12: "safety",
  13: "liveness",
  14: "assert",
};

function tlcStatistics(output: string, simulate: boolean) {
  const stats = /(\d+) states generated, (\d+) distinct states found, (\d+) states left on queue/.exec(output);
  return {
    states: stats ? { generated: Number(stats[1]), distinct: Number(stats[2]), leftOnQueue: Number(stats[3]) } : null,
    simulatedStatesChecked: simulate ? Number(/(\d+) states checked/.exec(output)?.[1]) : undefined,
    depth: Number(/The depth of the complete state graph search is (\d+)/.exec(output)?.[1]) || null,
  };
}

function tlcFacts(output: string, config: string, options: Static<typeof tlc>) {
  return {
    version: /^TLC2 Version (.+)$/m.exec(output)?.[1] ?? null,
    mode: options.simulate ? "random simulation" : "exhaustive breadth-first search",
    exhaustive: !options.simulate,
    config: { path: config, text: existsSync(config) ? readFileSync(config, "utf8") : null },
    simulate: options.simulate,
    checkDeadlock: options.checkDeadlock ?? "as configured",
    ...tlcStatistics(output, Boolean(options.simulate)),
  };
}

function tlcArgs(jar: string, metadir: string, config: string, file: string, options: Static<typeof tlc>) {
  const args = ["-XX:+UseParallelGC", "-cp", jar, "tlc2.TLC", "-metadir", metadir, "-config", config];
  if (options.checkDeadlock === false) args.push("-deadlock");
  if (options.workers) args.push("-workers", String(options.workers));
  if (options.simulate)
    args.push("-simulate", `num=${options.simulate.traces}`, "-depth", String(options.simulate.depth));
  args.push(file);
  return args;
}

async function runTlc(run: Runner, file: string, options: Static<typeof tlc>, timeoutSeconds?: number) {
  const jar = requireEnv("TLA2TOOLS_JAR", "TLC");
  const metadir = mkdtempSync(join(tmpdir(), "tlc-"));
  const config = options.config ?? file.replace(/\.tla$/, ".cfg");
  const args = tlcArgs(jar, metadir, config, file, options);
  const { code, output, timedOut } = await run("java", args).finally(() =>
    rmSync(metadir, { recursive: true, force: true }),
  );

  const facts = tlcFacts(output, config, options);
  if (timedOut) return { ...facts, ...timeoutResult(timeoutSeconds, output) };
  if (code === 0) {
    const meaning = options.simulate
      ? `TLC generated ${options.simulate.traces} random behaviors of depth at most ${options.simulate.depth} and found no violation; states off those behaviors were not checked.`
      : `TLC explored every reachable state of this model under the given config and found no violation of the configured invariants and properties.`;
    return { ...facts, verdict: "no_violation", meaning };
  }
  const kind = TLC_VIOLATIONS[code ?? -1];
  if (!kind) return { ...facts, ...errorResult(output) };
  const errors = output
    .split("\n")
    .filter((line) => line.startsWith("Error: ") && !line.includes("behavior up to this point"));
  const trace =
    /The behavior up to this point is:\n([\s\S]*?)\n(?=\d+ states generated|The number of states generated|Progress|Finished)/.exec(
      output,
    )?.[1];
  return {
    ...facts,
    verdict: "violation",
    violation: kind,
    meaning: `TLC found a reachable behavior of this model that violates a ${kind} condition.`,
    errors,
    trace: trace?.trim().split(/\n\s*\n/) ?? [],
  };
}

function apalacheArgs(
  runDir: string,
  file: string,
  options: Static<typeof apalache>,
  init: string | undefined,
  inv: string[] | undefined,
  length: number,
  extra: string[],
) {
  const args = ["check", `--out-dir=${join(runDir, "out")}`, `--run-dir=${runDir}`, `--length=${length}`, ...extra];
  if (options.config) args.push(`--config=${options.config}`);
  if (options.cinit) args.push(`--cinit=${options.cinit}`);
  if (options.next) args.push(`--next=${options.next}`);
  if (init) args.push(`--init=${init}`);
  if (inv?.length) args.push(`--inv=${inv.join(",")}`);
  args.push(file);
  return args;
}

function apalacheChecker(run: Runner, file: string, options: Static<typeof apalache>) {
  return async (init: string | undefined, inv: string[] | undefined, length: number, extra: string[]) => {
    const runDir = mkdtempSync(join(tmpdir(), "apalache-"));
    const args = apalacheArgs(runDir, file, options, init, inv, length, extra);
    try {
      const { output, timedOut } = await run("apalache-mc", args);
      const tracePath = join(runDir, "violation.itf.json");
      return {
        version: /APALACHE version: (\S+)/.exec(output)?.[1] ?? null,
        outcome: /The outcome is: (\w+)/.exec(output)?.[1] ?? null,
        trace: existsSync(tracePath) ? JSON.parse(readFileSync(tracePath, "utf8")).states : undefined,
        timedOut,
        output,
      };
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  };
}

async function runApalache(run: Runner, file: string, options: Static<typeof apalache>, timeoutSeconds?: number) {
  const check = apalacheChecker(run, file, options);

  const { length, invariant } = options;
  if ((length === undefined) === (invariant === undefined))
    throw new Error("Apalache needs either length, for a bounded check, or invariant, for an inductive check.");
  if (length !== undefined) return runBoundedApalache(check, options, length, timeoutSeconds);
  return runInductiveApalache(check, options, invariant!, timeoutSeconds);
}

async function runBoundedApalache(
  check: ReturnType<typeof apalacheChecker>,
  options: Static<typeof apalache>,
  length: number,
  timeoutSeconds?: number,
) {
  const { init } = options;
  const extra = [
    ...(options.temporal ? [`--temporal=${options.temporal.join(",")}`] : []),
    ...(options.checkDeadlock === false ? ["--no-deadlock"] : []),
  ];
  const result = await check(init, options.inv, length, extra);
  const facts = {
    version: result.version,
    mode: "bounded",
    length,
    init: init ?? "Init",
    inv: options.inv ?? [],
    temporal: options.temporal ?? [],
    checkDeadlock: options.checkDeadlock !== false,
  };
  return { ...facts, ...boundedApalacheVerdict(result, length, timeoutSeconds) };
}

function boundedApalacheVerdict(
  { outcome, trace, timedOut, output }: Awaited<ReturnType<ReturnType<typeof apalacheChecker>>>,
  length: number,
  timeoutSeconds?: number,
) {
  if (timedOut) return timeoutResult(timeoutSeconds, output);
  if (outcome === "NoError")
    return {
      verdict: "no_violation_up_to_length",
      meaning: `No execution of at most ${length} steps from the initial states violates the checked properties; longer executions were not explored.`,
    };
  if (outcome === "Error" || outcome === "Deadlock")
    return {
      verdict: outcome === "Error" ? "violation" : "deadlock",
      meaning: `Apalache found an execution of at most ${length} steps that ends in a ${outcome === "Error" ? "property violation" : "deadlock"}.`,
      trace,
    };
  return errorResult(output);
}

async function runInductiveApalache(
  check: ReturnType<typeof apalacheChecker>,
  options: Static<typeof apalache>,
  invariant: string,
  timeoutSeconds?: number,
) {
  const { init } = options;

  const steps = [
    { claim: `${init ?? "Init"} implies ${invariant}`, init, inv: [invariant], length: 0 },
    { claim: `${invariant} is preserved by every step`, init: invariant, inv: [invariant], length: 1 },
    ...(options.inv ?? []).map((inv) => ({
      claim: `${invariant} implies ${inv}`,
      init: invariant,
      inv: [inv],
      length: 0,
    })),
  ];
  const facts = {
    version: null as string | null,
    mode: "inductive",
    invariant,
    steps: [] as { claim: string; outcome: string | null }[],
  };
  for (const step of steps) {
    const result = await check(step.init, step.inv, step.length, ["--no-deadlock"]);
    facts.version = result.version;
    facts.steps.push({ claim: step.claim, outcome: result.outcome });
    if (result.timedOut) return { ...facts, ...timeoutResult(timeoutSeconds, result.output) };
    if (result.outcome === "Error")
      return { ...facts, verdict: "refuted", meaning: `Apalache refuted: ${step.claim}.`, trace: result.trace };
    if (result.outcome !== "NoError") return { ...facts, ...errorResult(result.output) };
  }
  const held = [invariant, ...(options.inv ?? [])].join(", ");
  return {
    ...facts,
    verdict: "inductive",
    meaning: `${invariant} holds initially and is preserved by every step, so ${held} hold in every reachable state for the constants this run fixed.`,
  };
}

async function runAlloy(run: Runner, file: string, options: Static<typeof alloy>, timeoutSeconds?: number) {
  const jar = requireEnv("ALLOY_JAR", "Alloy");
  const version = (await run("java", ["-jar", jar, "version"])).output.trim();
  const outDir = mkdtempSync(join(tmpdir(), "alloy-"));
  try {
    const args = [
      "-jar",
      jar,
      "exec",
      "-f",
      "-q",
      "-t",
      "none",
      "-o",
      outDir,
      ...(options.command ? ["-c", options.command] : []),
      file,
    ];
    const { code, output, timedOut } = await run("java", args);
    const facts = { version, command: options.command ?? "all" };
    if (timedOut) return { ...facts, ...timeoutResult(timeoutSeconds, output) };
    const receiptPath = join(outDir, "receipt.json");
    if (code !== 0 || !existsSync(receiptPath)) return { ...facts, ...errorResult(output) };
    const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
    const commands = Object.values(receipt.commands as Record<string, any>).map((command) => {
      const found = Boolean(command.solution);
      const outcome =
        command.type === "check"
          ? found
            ? "counterexample"
            : "no_counterexample_within_scope"
          : found
            ? "satisfiable"
            : "unsatisfiable_within_scope";
      const meaning = {
        counterexample: "Alloy found an instance within the scope that violates the assertion.",
        no_counterexample_within_scope:
          "No instance within the stated scope violates the assertion; larger scopes were not checked.",
        satisfiable: "Alloy found an instance within the scope that satisfies the predicate.",
        unsatisfiable_within_scope:
          "No instance within the stated scope satisfies the predicate; the run found nothing to show, and larger scopes were not checked.",
      }[outcome];
      return {
        name: command.name,
        type: command.type,
        source: command.source,
        scope: command.overall,
        bitwidth: command.bitwidth,
        outcome,
        meaning,
        instance: command.solution?.[0]?.instances,
      };
    });
    return {
      ...facts,
      solver: receipt.solver,
      verdict: "completed",
      meaning: "Each command has its own outcome within its own scope.",
      commands,
    };
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

const STANDARD_AXIOMS = ["propext", "Classical.choice", "Quot.sound"];

async function runLean(run: Runner, file: string, options: Static<typeof lean>, timeoutSeconds?: number) {
  const version = (await run("lean", ["--version"])).output.trim();
  const source = readFileSync(file, "utf8") + "\n" + options.theorems.map((name) => `#print axioms ${name}\n`).join("");
  const { output, timedOut } = await run("lean", ["--json", "--stdin"], source);
  const facts = { version, theorems: options.theorems, standardAxioms: STANDARD_AXIOMS };
  if (timedOut) return { ...facts, ...timeoutResult(timeoutSeconds, output) };
  const messages = output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
  const errors = messages.filter((m) => m.severity === "error").map((m) => `${m.pos.line}:${m.pos.column}: ${m.data}`);
  const sorry = messages.filter((m) => m.kind === "hasSorry").map((m) => `${m.pos.line}:${m.pos.column}: ${m.data}`);
  const axioms: Record<string, string[]> = {};
  for (const m of messages) {
    const match = /^'(.+)' (?:does not depend on any axioms|depends on axioms: \[(.*)\])$/.exec(m.data);
    if (match?.[1] !== undefined) axioms[match[1]] = match[2] ? match[2].split(", ") : [];
  }
  const extraAxioms = [...new Set(Object.values(axioms).flat())].filter(
    (axiom) => !STANDARD_AXIOMS.includes(axiom) && axiom !== "sorryAx",
  );
  const evidence = { errors, sorry, axioms, extraAxioms };
  if (errors.length || options.theorems.some((name) => !(name in axioms)))
    return {
      ...facts,
      ...evidence,
      verdict: "failed",
      meaning: "Lean rejected the file or could not audit every listed theorem.",
    };
  if (Object.values(axioms).some((list) => list.includes("sorryAx")))
    return {
      ...facts,
      ...evidence,
      verdict: "incomplete",
      meaning: "Lean accepted the file, but a listed theorem depends on sorry, so it is not proved.",
    };
  if (extraAxioms.length)
    return {
      ...facts,
      ...evidence,
      verdict: "proved_assuming_axioms",
      meaning: `The listed theorems are proved only relative to the extra axioms ${extraAxioms.join(", ")}.`,
    };
  return {
    ...facts,
    ...evidence,
    verdict: "proved",
    meaning: "Lean checked the listed theorems; they depend on no axioms beyond Lean's standard ones.",
  };
}

export const verify = {
  name: "verify",
  description:
    "Check a file with one formal engine. Returns JSON with the engine's version, the options used, the verdict, its meaning and evidence.",
  parameters,
  run: async (cwd: string, { path, engine, timeoutSeconds }: Params, env: NodeJS.ProcessEnv, signal?: AbortSignal) => {
    const file = resolve(cwd, path);
    const config = <T extends { config?: string }>(options: T): T =>
      options.config ? { ...options, config: resolve(cwd, options.config) } : options;
    if (!existsSync(file)) throw new Error(`${path} does not exist.`);
    // An engine's own temporary files, such as those apalache-mc's launcher leaves, go in a directory removed after the call.
    const scratch = mkdtempSync(join(tmpdir(), "verify-"));
    const run = runner(dirname(file), { ...env, TMPDIR: scratch }, timeoutSeconds, signal);
    const { tlc, apalache, alloy, lean } = engine;
    const result = await (
      tlc
        ? runTlc(run, file, config(tlc), timeoutSeconds)
        : apalache
          ? runApalache(run, file, config(apalache), timeoutSeconds)
          : alloy
            ? runAlloy(run, file, alloy, timeoutSeconds)
            : runLean(run, file, lean!, timeoutSeconds)
    ).finally(() => rmSync(scratch, { recursive: true, force: true }));
    const report = { engine: Object.keys(engine)[0], path, timeoutSeconds: timeoutSeconds ?? null, ...result };
    return { text: JSON.stringify(report, null, 2), ...report };
  },
};
