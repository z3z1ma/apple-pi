// A first stretch of work ninety minutes ago, then quiet, then a burst now: Mira's team of twenty-one agents with
// long hyphenated names in a tree four deep, and five views of the workspace. `burst` returns with the first stretch done;
// `run` runs the burst, so a test can open the page before it.
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { call, say, scriptedProvider, send, serve, settled, startHost, tempDir, type Step } from "./harness.ts";

const BEFORE = 90 * 60_000;
export const EARLY = ["validation-suite-runner", "context-review-followup", "peer-audit-crosscheck"];
const TEAM: Record<string, string[]> = {
  Mira: [
    "readme-runtime-audit",
    "readme-tools-audit",
    "readme-ui-audit",
    "readme-native-audit",
    "readme-screenshots-refresh",
  ],
  "readme-runtime-audit": ["runtime-lifecycle-crosscheck", "runtime-config-crosscheck"],
  "readme-tools-audit": ["tools-contract-crosscheck", "tools-budget-crosscheck"],
  "readme-ui-audit": ["readme-views-audit", "readme-workspace-audit"],
  "readme-views-audit": ["readme-trust-crosscheck", "readme-views-crosscheck"],
  "readme-workspace-audit": ["workspace-claims-crosscheck"],
  "readme-native-audit": ["native-tasks-crosscheck", "native-records-crosscheck", "native-verify-crosscheck"],
};
export const LATE = ["Mira", ...Object.values(TEAM).flat()];

export async function burst() {
  // Each agent starts what is left on its list, one per inference, then answers whenever it is woken.
  const lists: Record<string, string[]> = Object.fromEntries(
    [...LATE, ...EARLY].map((name) => [name, [...(TEAM[name] ?? [])]]),
  );
  lists.Mira = [...EARLY];
  const next =
    (name: string): Step =>
    (messages) => {
      const start = lists[name]!.shift();
      return start
        ? call("start", { name: start, message: `Audit what the README says about ${start}.` })(messages)
        : say("Checked.")(messages);
    };
  const { faux } = scriptedProvider(
    Object.fromEntries(Object.keys(lists).map((name) => [name, Array.from({ length: 32 }, () => next(name))])),
  );
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...a: []) {
      if (a.length) super(...a);
      else super(Real.now() - BEFORE);
    }
    static override now = () => Real.now() - BEFORE;
  } as DateConstructor;
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Check the README against the code.");
    await settled(host);
  } finally {
    globalThis.Date = Real;
  }
  const views = join(host.sharedRoot, "instruments");
  mkdirSync(views, { recursive: true });
  for (const name of ["claims-board", "audit-findings", "runtime-checks", "release-notes", "screenshot-diffs"])
    copyFileSync(join(import.meta.dirname, "fixtures", "places", "board.json"), join(views, `${name}.json`));
  const run = async () => {
    lists.Mira = [...TEAM.Mira!];
    await send(host, "Mira", "Now audit every section, with a team.");
    await settled(host);
  };
  return { host, server: await serve(host, 0, () => {}), run, began: Real.now() - BEFORE };
}
