// Run as an agent, not in the view: merely opening a result must never send mail.
interface Host {
  id: string;
  alias?: string | undefined;
  local: boolean;
  online: boolean;
  agents: { address: string; name: string }[];
}

export function pick(hosts: Host[], target: string) {
  const matches = hosts
    .filter((host) => host.online && !host.local)
    .flatMap((host) => {
      const address =
        host.alias && target.startsWith(`${host.alias}/`) ? host.id + target.slice(host.alias.length) : target;
      return host.agents.filter((a) => a.address === address || `${host.id}/${a.name}` === address);
    });
  if (matches.length !== 1) throw new Error(`Expected one writable remote agent at ${target}. Check peers.`);
  return matches[0]!;
}

async function call(operation: string, args: object) {
  const { APPLE_PI_URL, APPLE_PI_TOKEN } = process.env;
  if (!APPLE_PI_URL || !APPLE_PI_TOKEN) throw new Error("Run from an Apple Pi agent's shell.");
  const response = await fetch(`${APPLE_PI_URL}/api/ops/${operation}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${APPLE_PI_TOKEN}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error(`${operation}: ${await response.text()}`);
  return response.json();
}

async function ask([key, question, ...targets]: string[]) {
  if (!key || !/^[\w-]{1,64}$/.test(key) || !question?.trim() || !targets.length)
    throw new Error('Usage: node ask.ts round-key "question" host/name [host/UUID ...]');
  const { hosts } = (await call("peers", { writable: true })) as { hosts: Host[] };
  // Resolve the entire list before the first send. Never expand a substring into a broadcast.
  const reviewers = targets.map((target) => pick(hosts, target));
  if (new Set(reviewers.map((a) => a.address)).size !== reviewers.length) throw new Error("Repeated reviewer.");
  const requests = [];
  for (const [i, { address, name }] of reviewers.entries()) {
    const receipt = (await call("send", {
      id: `round-${key}-${i}`,
      request: address,
      message: `${question}\nReply using answers. Include exact evidence if permitted.`,
    })) as { id: string; status: string };
    requests.push({ address, name, id: receipt.id, atDispatch: receipt.status });
  }
  console.log(JSON.stringify({ question, requests }, null, 2));
}

if (import.meta.main) await ask(process.argv.slice(2));
