// A workspace with forty agents in the shape a real one grows into: four top-level agents the human talks to, each
// with helpers it started, some helpers with helpers of their own, a handful of short-lived forks, a few agents at
// work, two asking the human, one failed, one cut off by a host restart, and most of them settled and read.
// `seen` is what the human has read, as the page keeps it in localStorage under "apple-pi-seen" and "apple-pi-read".
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, say, scriptedProvider, send, settled, startHost, tempDir, until, type Step } from "./harness.ts";

const work = (name: string) =>
  call("bash", { command: `until [ -f ${name}.go ]; do sleep 0.2; done; echo ${name} done` });
const starts = (helpers: Record<string, string>) =>
  Object.entries(helpers).map(([name, message]) => call("start", { name, message }));
const failure: Step = () => {
  throw new Error("provider overloaded (529)");
};

const helpers = {
  Mira: {
    Kit: "Review the scanner patch and run fixture 204 against it.",
    Sol: "Build the board preview for task 1.",
    Inez: "Check option A of the layout at narrow widths.",
    Lou: "Find every caller of scanString.",
    Ned: "Summarise the last three parser bugs from the changelog.",
    Ora: "Measure the tokenizer on the 2 MB fixture.",
    Pia: "Draft the release note for the scanner fix.",
  },
  Kit: { Quin: "Run fixtures 1 to 120 against the patch.", Rho: "Run fixtures 121 to 240 against the patch." },
  Ada: {
    Bea: "Check the staging deploy settings.",
    Cal: "Compare the dashboard bundle sizes.",
    Dov: "List the feature flags the deploy touches.",
    Eli: "Read the incident notes from last week.",
    Fay: "Check the CDN cache headers.",
    Gus: "Verify the health checks.",
    Ari: "Collect the deploy timings of the last ten runs.",
  },
  Rex: {
    Hal: "Survey the workspace records by trajectory.",
    Ivy: "Count the commands per host.",
    Jem: "Find stack edits without a note.",
    Kai: "List the failed inferences.",
    Lev: "Check the checkpoint sizes.",
    Bo: "Sample ten long outputs.",
    Cy: "Find messages without a reply.",
  },
  Hal: { Max: "Count the entries per day.", Noa: "Count the entries per source." },
  Juno: {
    Oli: "Profile the cold start.",
    Pax: "Profile the warm start.",
    Quy: "Trace the font loading.",
    Ren: "Check the bundle for duplicates.",
    Yul: "Measure the first paint at 3G.",
    Zed: "Read the lighthouse report.",
  },
};

const said: Record<string, string> = {
  Sol: "The board preview builds. **Option A** keeps the filters reachable at every width; the e2e check passes on both.",
  Lou: "`scanString` has four callers:\n\n- `scanToken` in `scan.ts:41`\n- `scanTemplate` in `scan.ts:112`\n- two tests in `scan.test.ts`",
  Ned: "The last three parser bugs were all at end of input: an unterminated comment, a template literal and a string.",
  Ora: "The tokenizer takes **38 ms** on the 2 MB fixture, 4 ms more than before the patch.",
  Pia: "Release note drafted: *the scanner now reports an error token for a string left open at end of input*.",
  Rho: "Fixtures 121 to 240 pass with the patch.",
  Dov: "The deploy touches two flags: `board_v2` and `filters_inline`.",
  Eli: "Last week's incident was a stale CDN cache after a deploy; the fix was a purge step.",
  Fay: "The CDN sends `cache-control: max-age=300` for the bundle and `no-store` for the HTML.",
  Gus: "All three health checks answer in under 50 ms.",
  Ari: "The last ten deploys took between 3m 12s and 4m 40s; the median is 3m 51s.",
  Ivy: "One host ran 412 commands; the median load was 1.",
  Jem: "Two stack edits have no note: versions 14 and 31.",
  Kai: "Three inferences failed, all with provider overload.",
  Lev: "The checkpoints are between 2 and 9 MB.",
  Bo: "Ten long outputs sampled; the longest is 4 112 lines from a fixture run.",
  Cy: "Five messages have no reply; three are requests to the human that were answered in the terminal.",
  Max: "Entries per day: 1 204 on Monday, 2 311 on Tuesday.",
  Noa: "Most entries are tool results (61%), then the agents' own prose (27%).",
  Oli: "The cold start takes 1.9 s; most of it is the font files.",
  Pax: "The warm start takes 310 ms.",
  Quy: "Both fonts load before first paint; the mono face could wait.",
  Ren: "React appears once; `remark-gfm` pulls in a second copy of `micromark`.",
  Yul: "First paint at 3G is 2.6 s.",
  Zed: "Lighthouse scores 94 for performance; the largest item is the font.",
  Tam: "From the fork point the shorter fix is enough: clamp the slice in the reporter and leave the scanner alone.",
  Vic: "Fixture 204 also passes from the fork without the column fix.",
  Uma: "From the fork: the staging settings match production except for the log level.",
  Xan: "From the fork: the font is 61% of the cold start.",
};

// A helper sends its result to the agent that started it, quietly, then says it in its reply.
const starterOf = Object.fromEntries(
  Object.entries(helpers).flatMap(([starter, started]) => Object.keys(started).map((name) => [name, starter])),
);
const report = (name: string, text: string): Step[] =>
  starterOf[name] ? [call("send", { to: [starterOf[name]], quiet: true, message: text }), say(text)] : [say(text)];

export async function crowd() {
  const stateDir = tempDir("apple-pi-crowd-state-");
  const dir = tempDir("apple-pi-crowd-work-");
  const scripts: Record<string, Step[]> = {
    Mira: [
      ...starts(helpers.Mira),
      say("Seven helpers are on the scanner fix. I'll **merge** once Kit's run of 204 is back."),
    ],
    Kit: [...starts(helpers.Kit), ...report("Kit", "Quin and Rho split the fixtures between them."), work("kit")],
    Quin: [...report("Quin", "Fixtures 1 to 120 pass."), work("quin")],
    Inez: [
      call("send", {
        request: "human",
        message: "At 320 px the filter row wraps to three lines. Is a horizontal scroll acceptable there?",
      }),
      say("Asked the human."),
    ],
    Ada: [
      ...starts(helpers.Ada),
      say(
        "The deploy check is split seven ways. **Cal's** bundle comparison is the one that matters for the 480 px pane.",
      ),
      say("The bundle comparison failed. It can retry once the provider answers."),
    ],
    Bea: [
      call("send", {
        request: "human",
        message: "Staging still uses the old token scope. May I rotate the deploy token?",
      }),
      say("Asked the human."),
    ],
    Cal: [failure],
    Rex: [...starts(helpers.Rex), say("The survey is out to seven helpers.")],
    Hal: [...starts(helpers.Hal), ...report("Hal", "Max and Noa count the entries."), work("hal")],
    Juno: [...starts(helpers.Juno), say("Six profiles are running."), work("juno")],
    Wes: [call("monitor", { command: "sleep 600" }), say("The sample runs in the background.")],
  };
  for (const [name, text] of Object.entries(said)) scripts[name] = report(name, text);
  const { faux } = scriptedProvider(scripts);
  let host = await startHost(stateDir, dir, faux);

  await send(host, "Mira", "The parser fails on fixtures 117 and 204. Find out why and split the work.");
  await host.call(null, "start", {
    name: "Ada",
    message: "Check that the dashboard deploy is ready for the new board.",
  });
  await host.call(null, "start", { name: "Rex", message: "Survey the workspace records." });
  await host.call(null, "start", { name: "Juno", message: "Find out why the board is slow to start." });
  await until(() => host.state().trajectories.length === 35, "the started helpers", 60_000);
  await settled(host);
  const entryOf = (name: string) => host.entries(name).findLast(({ entry }) => entry.type === "message")!.entry.id;
  for (const [name, from] of [
    ["Tam", "Mira"],
    ["Vic", "Kit"],
    ["Uma", "Ada"],
    ["Xan", "Juno"],
    ["Wes", "Rex"],
  ] as const)
    await host.call(null, "fork", { name, from, entry: entryOf(from), message: "Take it from here and report back." });
  await until(
    () => host.state().commands.some((c) => c.trajectory === "Wes" && c.state === "running"),
    "Wes's long command",
    30_000,
  );
  await until(() => host.state().trajectories.every((t) => t.state === "idle" && t.pending === 0), "the forks", 30_000);

  // A host restart cuts Wes off; the agents at work start after it.
  await host.stop();
  host = await startHost(stateDir, dir, faux);
  for (const name of ["Kit", "Quin", "Hal", "Juno"]) await send(host, name, "Go on with the run.");
  await until(
    () =>
      ["Kit", "Quin", "Hal", "Juno"].every((name) =>
        host.state().commands.some((c) => c.trajectory === name && c.state === "running"),
      ),
    "the running agents",
    30_000,
  );

  const active = new Set(["Mira", "Kit", "Quin", "Inez", "Ada", "Bea", "Cal", "Hal", "Wes", "Juno"]);
  const read = host.state().trajectories.filter((t) => !active.has(t.name));
  const seen = {
    "apple-pi-seen": JSON.stringify(Object.fromEntries(read.map((t) => [t.id, t.last_seq]))),
    "apple-pi-read": JSON.stringify(Object.fromEntries(read.map((t) => [t.id, t.written]))),
  };
  const finish = (name: string) => writeFileSync(join(dir, `${name.toLowerCase()}.go`), "");
  return { host, stateDir, dir, scripts, seen, active, finish };
}
