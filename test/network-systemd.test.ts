import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { provisionUsers } from "../src/network-systemd.ts";

// Simulate NSS, runuser and systemd only. Real CLI, shell unit installer, HOME discovery,
// stdin transport, roster and peer files, but no privileges or interactive login.
function machine(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "network-systemd-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const users = ["operator", "alex", "sam"];
  const home = (user: string, ...parts: string[]) => join(root, user, ...parts);
  for (const user of users) mkdirSync(home(user));
  const calls: string[] = [];
  const run = (cmd: string, args: string[], input?: string) => {
    calls.push([cmd, ...args].join(" "));
    const user = args[1]!;
    const uid = 1000 + users.indexOf(user);
    if (cmd === "getent") {
      assert.ok(users.includes(user));
      return `${user}:x:${uid}:100::${home(user)}:/bin/bash\n`;
    }
    if (cmd !== "runuser") return "";
    assert.ok(args.includes(`HOME=${home(user)}`));
    assert.ok(args.includes(`XDG_RUNTIME_DIR=/run/user/${uid}`));
    const [bin, ...rest] = args.slice(args.indexOf(`DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/${uid}/bus`) + 1);
    if (bin === "systemctl") return "";
    const cli = bin === "/usr/local/bin/apple-pi";
    return execFileSync(cli ? process.execPath : bin!, cli ? ["src/network-cli.ts", ...rest] : rest, {
      encoding: "utf8",
      env: { HOME: home(user), PATH: process.env.PATH },
      ...(input ? { input } : {}),
      stdio: "pipe",
    });
  };
  const deploy = (...args: string[]) => provisionUsers(["--relay-user", "operator", ...args], run);
  return { calls, home, deploy, run };
}

test("provision-users previews offline; rejects unsafe accounts and ambiguous inputs", () => {
  const never = (): string => assert.fail("preview must not call the OS");
  const preview = provisionUsers(["--host", "lab", "alex", "sam", "--plan"], never);
  assert.ok("local" in preview);
  assert.deepEqual(
    preview.local.map((peer) => peer.id),
    ["alex-lab", "sam-lab"],
  );
  assert.equal(preview.remote.length, 0);
  for (const args of [
    [],
    ["alex"],
    ["--relay-only", "alex"],
    ["--peers-only"],
    ["--peers-only", "alex", "--relay-only"],
    ["--peers-only", "alex", "--relay-user", "operator"],
    ["--peers-only", "alex", "--manifest", "team"],
    ["--peers-only", "alex", "--host", "lab"],
    ["--relay-only", "--host", "lab"],
    ["--host", "lab", "root"],
    ["--host", "lab", "--", "alex", "--plan"],
    ["--host", "lab", "apple-pi-relay"],
    ["--host", "lab", "sam", "sam"],
    ["--host", "lab", "alex", "--manifest", "team"],
    ["--host", "lab", "alex", "--bin", "/bin/cli\nExtra=bad"],
    ["--host", "lab", "alex", "--plan", "--plan"],
  ])
    assert.throws(() => provisionUsers(args, never), /Usage|distinct/);
  assert.throws(
    () =>
      provisionUsers(["--host", "lab", "alex"], (cmd) =>
        cmd === "getent" ? "apple-pi-relay:x:0:0::/root:/bin/sh" : "",
      ),
    /privileged/,
  );
});

test("preflight checks all users before modifying any account", (t) => {
  const { calls, deploy } = machine(t);
  assert.throws(() => deploy("--host", "lab", "alex", "missing"), /Missing Linux account missing/);
  assert.ok(calls.every((line) => line.startsWith("getent ") || line.startsWith("systemctl show")));
});

const unix = { skip: process.platform === "win32" };
test(
  "provision-users enables lingering, installs only the matching peer and replays without replacing files or restarting",
  unix,
  (t) => {
    const { calls, home, deploy } = machine(t);
    const summary = deploy("--host", "lab", "alex", "sam");
    const secret = home("operator", "relay", "hub.json");
    const roster = JSON.parse(readFileSync(secret, "utf8"));
    assert.equal(roster.peers.length, 2);
    const ino = statSync(secret).ino;
    for (const user of ["operator", "alex", "sam"]) {
      const unit = user === "operator" ? "apple-pi-hub.service" : "apple-pi.service";
      const path = home(user, ".config/systemd/user", unit);
      assert.equal(readFileSync(path, "utf8"), readFileSync(join("examples/network", unit), "utf8"));
      assert.ok(calls.includes(`loginctl enable-linger ${user}`));
      assert.ok(
        calls.some(
          (line) => line.startsWith(`runuser -u ${user} `) && line.endsWith(`systemctl --user enable --now ${unit}`),
        ),
      );
      if (user === "operator") continue;
      const config = home(user, ".config/apple-pi/network.json");
      assert.equal(statSync(config).mode & 0o777, 0o600);
      assert.deepEqual(
        JSON.parse(readFileSync(config, "utf8")),
        JSON.parse(readFileSync(home("operator", `relay/invites/${user}-lab.json`), "utf8")),
      );
    }
    deploy("--host", "lab", "alex");
    assert.throws(() => deploy("--host", "west", "alex"), /existing owners/);
    assert.equal(statSync(secret).ino, ino);
    assert.ok(!calls.some((line) => line.includes(" restart ")));
    for (const peer of roster.peers) assert.ok(!JSON.stringify({ summary, calls }).includes(peer.token));
    const custom = home("sam", ".config/systemd/user/apple-pi.service");
    writeFileSync(custom, "custom unit");
    assert.throws(() => deploy("--host", "lab", "sam"), /conflicting/);
    assert.equal(readFileSync(custom, "utf8"), "custom unit");
  },
);

test(
  "Terraform-shaped data maps owners to logins; staging defers hosts but starts relay and never prunes",
  unix,
  (t) => {
    const { calls, home, deploy } = machine(t);
    const file = home("team.json");
    const peer = { id: "al-1", host: "QA node 1", user: "alex", owner: "-al" };
    const url = "ws://127.0.0.1:5740";
    const write = (peers: unknown[]) => writeFileSync(file, JSON.stringify({ url, peers }));
    const install = () => deploy("--host", peer.host, "--manifest", file, "--defer-start");
    write([{ ...peer, url: "ws://127.0.0.1:5741" }]);
    assert.throws(install, /local peer/);
    assert.throws(() => deploy("--manifest", file, "--host", "qa node 1"), /matches --host/);
    assert.equal(calls.length, 0);
    const secure = { ...peer, url: "wss://elsewhere.test" };
    write([secure, { ...peer, id: "al-2", host: "render", user: "sam" }]);
    install();
    const installed = JSON.parse(readFileSync(home("alex", ".config/apple-pi/network.json"), "utf8"));
    assert.equal(installed.owner, "-al");
    assert.equal(installed.url, secure.url);
    assert.ok(!existsSync(home("sam", ".config")));
    assert.ok(calls.some((line) => line.endsWith("enable apple-pi.service")));
    assert.ok(calls.some((line) => line.endsWith("enable --now apple-pi-hub.service")));
    write([secure]);
    assert.throws(install, /never prunes/);
  },
);

test("relay-only initializes, reconciles remote peers and reuses an existing roster without pruning", unix, (t) => {
  const { calls, home, deploy } = machine(t);
  const hub = home("operator", "relay/hub.json");
  deploy("--relay-only");
  assert.deepEqual(JSON.parse(readFileSync(hub, "utf8")).peers, []);
  const manifest = home("team.json");
  const peer = { id: "n1", host: "compute", user: "remote", owner: "al" };
  writeFileSync(manifest, JSON.stringify({ url: "wss://relay.test", peers: [peer] }));
  deploy("--relay-only", "--manifest", manifest);
  const saved = readFileSync(hub, "utf8");
  assert.equal(JSON.parse(saved).peers[0].id, "n1");
  deploy("--relay-only");
  assert.equal(readFileSync(hub, "utf8"), saved);
  assert.ok(!calls.some((line) => line.includes("apple-pi.service") || line.includes("getent passwd remote")));
  writeFileSync(hub, "broken");
  assert.throws(() => deploy("--relay-only"), /Roster update failed/);
  assert.equal(readFileSync(hub, "utf8"), "broken");
});

test(
  "peers-only checks joined credentials as each account before installing any services, with no relay",
  unix,
  (t) => {
    const { calls, home, run } = machine(t);
    const install = (...args: string[]) => provisionUsers(["--peers-only", "alex", "sam", ...args], run);
    install("--plan");
    assert.equal(calls.length, 0);
    const config = (user: string) => home(user, ".config/apple-pi/network.json");
    const join = (user: string) =>
      writeFileSync(
        config(user),
        JSON.stringify({
          kind: "peer",
          id: user,
          host: "lab",
          owner: "al",
          user: "label",
          token: "a".repeat(43),
          url: "wss://relay.test",
        }),
        { mode: 0o600 },
      );
    for (const user of ["alex", "sam"]) mkdirSync(home(user, ".config/apple-pi"), { recursive: true, mode: 0o700 });
    join("alex");
    assert.throws(() => install(), /sam's joined peer/);
    writeFileSync(config("sam"), JSON.stringify({ kind: "hub", peers: [] }), { mode: 0o600 });
    assert.throws(() => install(), /sam's joined peer/);
    assert.ok(!existsSync(home("alex", ".config/systemd")));
    join("sam");
    const summary = install("--defer-start");
    for (const user of ["alex", "sam"]) {
      assert.ok(
        calls.some((line) => line.startsWith(`runuser -u ${user} `) && line.endsWith(`network check ${config(user)}`)),
      );
      assert.ok(calls.includes(`loginctl enable-linger ${user}`));
      assert.ok(
        calls.some((line) => line.startsWith(`runuser -u ${user} `) && line.endsWith("enable apple-pi.service")),
      );
    }
    assert.ok(!calls.some((line) => /apple-pi-relay|apple-pi-hub|network (join|apply|team)/.test(line)));
    assert.ok(!JSON.stringify({ summary, calls }).includes("a".repeat(43)));
  },
);
