import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { realpathSync, existsSync, chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { request } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { networkFile, readPort, readPublicOrigin, readStateDir } from "../src/startup-config.ts";
import { rows, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

const MAIN = join(import.meta.dirname, "..", "src", "main.ts");

// The environment of a shell with no provider key, an isolated state directory, and an `open` that records what it
// was asked to open instead of opening a browser.
function environment(stateDir: string) {
  const bin = tempDir("apple-pi-bin-");
  writeFileSync(join(bin, "open"), `#!/bin/sh\necho "$@" >> ${join(bin, "opened")}\n`);
  chmodSync(join(bin, "open"), 0o755);
  writeFileSync(join(bin, "xdg-open"), readFileSync(join(bin, "open")), { mode: 0o755 });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/_API_KEY$|^APPLE_PI_|^PI_CODING_AGENT_DIR$/.test(name)),
  );
  return {
    env: { ...env, PATH: `${bin}:${process.env.PATH}`, HOME: stateDir, APPLE_PI_STATE_DIR: stateDir, PORT: "0" },
    opened: join(bin, "opened"),
  };
}

async function exchange(link: string) {
  const { origin, hash } = new URL(link);
  const response = await fetch(`${origin}/api/session`, {
    method: "POST",
    body: JSON.stringify({ code: hash.slice(6) }),
  });
  assert.equal(response.status, 200);
  return (await response.json()) as { token: string; cwd: string; person: { id: string } };
}

test("src/main.ts without a key names the variable and exits; with one it serves the page and the state, opens sign-in links, attaches a second view and stops cleanly on SIGINT", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const cwd = tempDir("apple-pi-work-");
  const { env, opened } = environment(stateDir);

  const keyless = spawnSync(process.execPath, [MAIN], { cwd, env, encoding: "utf8", timeout: 60000 });
  assert.equal(keyless.status, 1);
  assert.match(
    keyless.stderr,
    /Model fireworks\/accounts\/fireworks\/models\/kimi-k3p1-pro is not usable: FIREWORKS_API_KEY is not set\./,
  );

  const keyed = { ...env, FIREWORKS_API_KEY: "not-a-real-key" };
  const child = spawn(process.execPath, [MAIN], { cwd, env: keyed, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  try {
    const url = (await until(() => /UI: (\S+)/.exec(out)?.[1], "the host's URL", 30000))!;
    const first = (await until(() => /Sign in: (\S+)/.exec(out)?.[1], "a sign-in link"))!;
    assert.match(await (await fetch(url)).text(), /<html/i, "the page");
    const code = new URLSearchParams(new URL(first).hash.slice(1)).get("code");
    const { token } = (await (
      await fetch(`${url}api/session`, { method: "POST", body: JSON.stringify({ code }) })
    ).json()) as { token: string };
    const state = (await (
      await fetch(`${url}api/state`, { headers: { authorization: `Bearer ${token}` } })
    ).json()) as { host: { pid: number }; trajectories: unknown[] };
    assert.equal(state.host.pid, child.pid);
    assert.equal(state.trajectories.length, 1, "a fresh state directory starts with one agent");

    child.stdin.write("\n");
    await until(() => out.match(/Sign in: /g)!.length === 2, "a second sign-in link on Enter");
    await until(
      () => readFileSync(opened, { encoding: "utf8", flag: "a+" }).trim().split("\n").length === 2,
      "both links opened",
    );

    const other = tempDir("apple-pi-work-");
    const second = spawnSync(process.execPath, [MAIN], { cwd: other, env, encoding: "utf8", timeout: 60000 });
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, new RegExp(`Attached to Apple Pi host pid ${child.pid}`));
    const link = /Sign in: (\S+)/.exec(second.stdout)![1]!;
    assert.equal(new URL(link).origin, new URL(first).origin);
    const attached = await exchange(link);
    assert.equal(realpathSync(attached.cwd), realpathSync(other));
    assert.notEqual(attached.token, token);
    assert.equal(existsSync(join(other, ".apple-pi")), false);
    const stillFirst = await fetch(`${url}api/session`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(((await stillFirst.json()) as { cwd: string }).cwd, realpathSync(cwd));

    child.kill("SIGINT");
    assert.equal(await exited, 0);
    assert.match(out, /Stopping host\.\.\.\nHost stopped\./);
    assert.deepEqual(rows(stateDir, `SELECT stop FROM hosts WHERE pid = ${child.pid}`), [["deliberate"]]);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
});

test("an explicitly configured HTTPS proxy origin preserves local origin checks and launch authentication", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const cwd = tempDir("apple-pi-work-");
  const { env } = environment(stateDir);
  const remote = "https://workspace.example.test";
  const child = spawn(process.execPath, [MAIN], {
    cwd,
    env: { ...env, FIREWORKS_API_KEY: "not-a-real-key", APPLE_PI_PUBLIC_ORIGIN: remote },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  try {
    const url = (await until(() => /UI: (\S+)/.exec(out)?.[1], "host URL", 60000))!;
    const link = (await until(() => /Remote sign in: (\S+)/.exec(out)?.[1], "remote launch link"))!;
    assert.equal(new URL(link).origin, remote);
    const headers = { host: new URL(remote).host, origin: remote };
    const fetch = (url: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
      new Promise<Response>((resolve, reject) => {
        const req = request(url, options, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 200 })));
        });
        req.on("error", reject);
        req.end(options.body);
      });
    assert.equal((await fetch(url, { headers })).status, 200);
    assert.equal((await fetch(url, { headers: { ...headers, origin: "https://other.example.test" } })).status, 403);
    assert.equal((await fetch(url, { headers: { host: "other.example.test" } })).status, 403);
    assert.equal((await fetch(`${url}api/state`, { headers })).status, 401);
    const code = new URLSearchParams(new URL(link).hash.slice(1)).get("code");
    const response = await fetch(`${url}api/session`, { method: "POST", headers, body: JSON.stringify({ code }) });
    assert.equal(response.status, 200);
    const { token } = (await response.json()) as { token: string };
    assert.equal(
      (await fetch(`${url}api/state`, { headers: { ...headers, authorization: `Bearer ${token}` } })).status,
      200,
    );
    assert.equal(
      (await fetch(`${url}api/session`, { method: "POST", headers, body: JSON.stringify({ code }) })).status,
      401,
    );
  } finally {
    child.kill("SIGINT");
    await new Promise((resolve) => child.once("exit", resolve));
  }
});

test("startup configuration validates port and canonical HTTPS origin", () => {
  assert.throws(() => readStateDir(""), /APPLE_PI_STATE_DIR must be a nonempty path/);
  assert.throws(() => readStateDir(undefined, "relative"), /absolute home directory/);
  for (const port of ["", "-1", "65536", "1.5", "abc", " 80", "0x50", "1e3"])
    assert.throws(() => readPort(port), /PORT must be an integer/);
  assert.equal(readPort("0"), 0);
  assert.equal(readPort("65535"), 65535);
  for (const origin of [
    "invalid",
    "http://example.test",
    "https://example.test/",
    "https://example.test/path",
    "https://username@example.test",
  ])
    assert.throws(() => readPublicOrigin(origin), /APPLE_PI_PUBLIC_ORIGIN must be an HTTPS origin/);
  assert.equal(readPublicOrigin(""), undefined);
  assert.equal(readPublicOrigin("https://example.test:444"), "https://example.test:444");
});

test("the retired restore command is rejected without opening a profile", () => {
  const stateDir = tempDir("apple-pi-state-");
  const cwd = tempDir("apple-pi-work-");
  const { env } = environment(stateDir);
  const child = spawnSync(process.execPath, [MAIN, "restore", join(cwd, "snapshot")], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 60000,
  });
  assert.equal(child.status, 1);
  assert.equal(child.stderr.trim(), "Unknown command restore. Run apple-pi --help for usage.");
  assert.deepEqual(readdirSync(stateDir), []);
});

test("invalid startup configuration is refused before initializing state", () => {
  const stateDir = tempDir("apple-pi-state-");
  const cwd = tempDir("apple-pi-work-");
  const { env } = environment(stateDir);
  for (const [override, message] of [
    [{ PORT: "65536" }, /PORT must be an integer/],
    [{ APPLE_PI_PUBLIC_ORIGIN: "http://workspace.example.test" }, /APPLE_PI_PUBLIC_ORIGIN must be an HTTPS origin/],
  ] as const) {
    const child = spawnSync(process.execPath, [MAIN], {
      cwd,
      env: { ...env, ...override },
      encoding: "utf8",
      timeout: 60000,
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, message);
    assert.deepEqual(readdirSync(stateDir), []);
  }
});

test("an occupied loopback port refuses startup, cleans up and preserves the crash service gate", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const cwd = tempDir("apple-pi-work-");
  const { env } = environment(stateDir);
  const { faux } = scriptedProvider({});
  const crashed = await startHost(stateDir, cwd, faux);
  const agent = crashed.state().trajectories[0]!;
  await crashed.stop();
  // Simulate an unrecorded stop without leaving actual orphan processes.
  const db = new DatabaseSync(join(stateDir, "workspace.db"));
  db.exec("UPDATE hosts SET pid = 2147483647, stopped_at = NULL, stop = NULL");
  db.close();
  const services = join(stateDir, "trajectories", agent.id, "services");
  mkdirSync(services, { recursive: true });
  writeFileSync(join(services, "waiting"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });

  const blocker = createServer();
  await new Promise<void>((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(0, "127.0.0.1", resolve);
  });
  try {
    const child = spawnSync(process.execPath, [MAIN], {
      cwd,
      env: { ...env, PORT: String((blocker.address() as AddressInfo).port), FIREWORKS_API_KEY: "not-a-real-key" },
      encoding: "utf8",
      timeout: 60000,
    });
    assert.equal(child.status, 1, child.stderr);
    assert.match(child.stderr, /EADDRINUSE/);
    assert.doesNotMatch(child.stdout, /Sign in:/);
    assert.deepEqual(rows(stateDir, "SELECT stop FROM hosts ORDER BY started_at"), [["crash"], ["crash"]]);
    const restarted = await startHost(stateDir, cwd, faux);
    const server = await serve(restarted, 0, () => {});
    try {
      assert.deepEqual(
        restarted.state().extensions.map((e) => [e.name, e.state]),
        [["waiting", "waiting"]],
      );
      assert.equal(restarted.state().commands.length, 0, "the service was never started");
    } finally {
      await restarted.stop();
      await server.close();
    }
  } finally {
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  }
});

function launch(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) {
  const child = spawn(process.execPath, [MAIN, ...args], { cwd, env });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  return {
    child,
    exited,
    output: () => out,
    ready: () =>
      until(
        () => {
          const link = /(?:Sign in: |APPLE_PI_DESKTOP_URL=)(\S+)/.exec(out)?.[1];
          if (!link && child.exitCode !== null) throw new Error(`CLI exited ${child.exitCode}: ${out}`);
          return link;
        },
        "CLI launch",
        60000,
      ),
  };
}

test("--headless owns a foreground host without launching a view; only a normal second shell gets links", async () => {
  const cwd = tempDir("apple-pi-work-");
  const { env, opened } = environment(tempDir("apple-pi-state-"));
  const config: NodeJS.ProcessEnv = {
    ...env,
    FIREWORKS_API_KEY: "fake-key",
    APPLE_PI_PUBLIC_ORIGIN: "https://workspace.example.test",
  };
  delete config.PORT;
  const owner = launch(cwd, config, "--headless");
  try {
    const url = await until(() => /UI: (\S+)/.exec(owner.output())?.[1], "headless UI", 60000);
    assert.notEqual(new URL(url!).port, "4740");
    owner.child.stdin.end("\n");
    const duplicate = spawnSync(process.execPath, [MAIN, "--headless"], { cwd, env, encoding: "utf8", timeout: 60000 });
    assert.equal(duplicate.status, 1);
    assert.match(duplicate.stderr, /Another host owns this profile/);
    assert.doesNotMatch(duplicate.stdout + duplicate.stderr, /#code=|Attached to/);
    assert.equal(existsSync(opened), false);
    const second = spawnSync(process.execPath, [MAIN], { cwd, env, encoding: "utf8", timeout: 60000 });
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, new RegExp(`Attached to Apple Pi host pid ${owner.child.pid}`));
    assert.match(second.stdout, /Remote sign in: https:\/\/workspace\.example\.test\/#code=/);
    const link = /Sign in: (\S+)/.exec(second.stdout)![1]!;
    assert.equal(new URL(link).origin, new URL(url!).origin);
    await exchange(link);
    owner.child.kill("SIGTERM");
    assert.equal(await owner.exited, 0);
    assert.doesNotMatch(owner.output(), /#code=|Sign in|Enter opens/);
  } finally {
    if (owner.child.exitCode === null) owner.child.kill("SIGKILL");
  }
});

test("--headless rejects desktop mode, extra arguments and invalid explicit ports before opening a profile", () => {
  const state = tempDir("apple-pi-state-");
  const { env } = environment(state);
  for (const [args, override, message] of [
    [[], { APPLE_PI_DESKTOP: "1" }, /--headless cannot be combined/],
    [["extra"], {}, /--headless cannot be combined/],
    [[], { PORT: "" }, /PORT must be an integer/],
  ] as const) {
    const result = spawnSync(process.execPath, [MAIN, "--headless", ...args], {
      env: { ...env, ...override },
      encoding: "utf8",
      timeout: 60000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.deepEqual(readdirSync(state), []);
  }
});

test("simultaneous launches share one default home, not the project; desktop companions never own shutdown", async () => {
  const home = tempDir("apple-pi-home-");
  const a = tempDir("apple-pi-a-"),
    b = tempDir("apple-pi-b-");
  const env: NodeJS.ProcessEnv = { ...environment(home).env, FIREWORKS_API_KEY: "fake-key", APPLE_PI_DESKTOP: "1" };
  delete env.APPLE_PI_STATE_DIR;
  const first = launch(a, env),
    second = launch(b, env);
  const clients = [first, second];
  try {
    const [one, two] = await Promise.all([first.ready(), second.ready()]);
    assert.equal(new URL(one).origin, new URL(two).origin);
    assert.equal(realpathSync((await exchange(one)).cwd), realpathSync(a));
    assert.equal(realpathSync((await exchange(two)).cwd), realpathSync(b));
    for (const dir of [a, b]) assert.equal(existsSync(join(dir, ".apple-pi")), false);
    const state = join(home, ".apple-pi");
    assert.ok(existsSync(join(state, "workspace.db")));
    const owner = clients.find(
      (client) => client.output().includes("Apple Pi host ") && !client.output().includes("Attached"),
    )!;
    const companion = clients.find((client) => client !== owner)!;
    assert.match(companion.output(), new RegExp(`Attached to Apple Pi host pid ${owner.child.pid}`));
    companion.child.stdin.end();
    assert.equal(await companion.exited, 0);
    assert.equal((await fetch(new URL(one).origin)).status, 200);
    const third = launch(b, env);
    clients.push(third);
    await third.ready();
    owner.child.stdin.end();
    assert.equal(await owner.exited, 0);
    assert.equal(await third.exited, 0, "an attached shell exits when its owner does");
    assert.match(owner.output(), /Host stopped\./);
  } finally {
    for (const { child } of clients) if (child.exitCode === null) child.kill("SIGKILL");
  }
});

test("an unreachable owner is not replaced; a crash releases the profile but not its installation identity", async () => {
  const cwd = tempDir("apple-pi-work-"),
    state = tempDir("apple-pi-state-");
  const env = { ...environment(state).env, APPLE_PI_DESKTOP: "1", FIREWORKS_API_KEY: "fake-key" };
  const first = launch(cwd, env);
  const clients = [first];
  try {
    const url = await first.ready();
    const identity = () => readFileSync(join(state, "installation.json"), "utf8");
    const initial = identity();
    first.child.kill("SIGSTOP");
    const refused = spawnSync(process.execPath, [MAIN], { env, cwd, encoding: "utf8", timeout: 60000 });
    assert.equal(refused.status, 1, refused.stderr);
    assert.match(refused.stderr, /unavailable.*No takeover/);
    assert.doesNotMatch(refused.stdout, /DESKTOP_URL=/);
    first.child.kill("SIGCONT");
    await exchange(url);
    first.child.kill("SIGKILL");
    await first.exited;
    const next = launch(cwd, env);
    clients.push(next);
    await exchange(await next.ready());
    assert.equal(identity(), initial);
    next.child.stdin.end();
    assert.equal(await next.exited, 0);
    const record = JSON.parse(initial);
    writeFileSync(join(state, "installation.json"), JSON.stringify({ ...record, machine: "another" }));
    const foreign = spawnSync(process.execPath, [MAIN], { env, cwd, encoding: "utf8", timeout: 60000 });
    assert.equal(foreign.status, 1);
    assert.match(foreign.stderr, /different machine/);
  } finally {
    for (const { child } of clients) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
});

test("a named CLI launch prints distinct links without opening a browser, including on re-entry", async () => {
  const home = tempDir("apple-pi-home-");
  const state = join(home, "profile");
  const users = join(home, "users.json");
  const { env, opened } = environment(home);
  const cwd = tempDir("apple-pi-work-");
  writeFileSync(
    users,
    JSON.stringify({
      users: [
        { id: "alex", name: "Alex", role: "owner" },
        { id: "sam", name: "Sam" },
      ],
    }),
  );
  const config = { ...env, APPLE_PI_STATE_DIR: state, APPLE_PI_USERS_FILE: users };
  const owner = launch(cwd, { ...config, FIREWORKS_API_KEY: "fake-key" });
  try {
    const link = await until(() => /Sign in \(alex\): (\S+)/.exec(owner.output())?.[1], "named CLI link", 60000);
    assert.equal((await exchange(link!)).person.id, "alex");
    const second = spawnSync(process.execPath, [MAIN], { env: config, cwd, encoding: "utf8", timeout: 60000 });
    assert.equal(second.status, 0, second.stderr);
    assert.equal((await exchange(/Sign in \(sam\): (\S+)/.exec(second.stdout)![1]!)).person.id, "sam");
    assert.equal(existsSync(opened), false);
    owner.child.kill("SIGINT");
    assert.equal(await owner.exited, 0);
  } finally {
    if (owner.child.exitCode === null) owner.child.kill("SIGKILL");
  }
});

test("only the default profile discovers a private network file, with an explicit opt-out", () => {
  const home = tempDir("network-home-");
  const state = join(home, ".apple-pi");
  const dir = join(home, ".config", "apple-pi");
  const path = join(dir, "network.json");
  assert.equal(networkFile(state, undefined, home), undefined);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, "{}", { mode: 0o600 });
  assert.equal(networkFile(state, undefined, home), path);
  assert.equal(networkFile(join(home, "demo"), undefined, home), undefined);
  chmodSync(path, 0o644);
  assert.throws(() => networkFile(state, undefined, home), /chmod 600/);
  assert.equal(networkFile(state, "off", home), undefined);
  assert.equal(networkFile(state, "custom.json", home), "custom.json");
});
