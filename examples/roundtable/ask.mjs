// Run as an agent, not in the view: merely opening a result must never send mail.
const [key, question, ...targets] = process.argv.slice(2);
if (!key || !/^[\w-]{1,64}$/.test(key) || !question?.trim() || !targets.length)
  throw new Error('Usage: apple-pi run ask.mjs round-key "question" host/name [host/UUID ...]');

// Resolve everyone before sending. Require a host even when a bare name happens to be unique.
const reviewers = [];
for (const target of targets) {
  const [, identifier] = target.split("/");
  if (!identifier) throw new Error(`Use host/name or host/UUID for ${target}.`);
  const { hosts } = await pi.peers({ search: target, exact: true, writable: true });
  const [host] = hosts;
  if (hosts.length !== 1 || !host?.online || host.local || !host.available || host.agents.length !== 1)
    throw new Error(`Expected one writable remote agent at ${target}. Check peers.`);
  const [reviewer] = host.agents;
  if (!reviewer?.writable || (identifier !== reviewer.id && identifier !== reviewer.name))
    throw new Error(`Directory did not return an exact writable match for ${target}.`);
  reviewers.push(reviewer);
}
if (new Set(reviewers.map((a) => a.address)).size !== reviewers.length) throw new Error("Repeated reviewer.");

const requests = [];
for (const [i, { address, name }] of reviewers.entries()) {
  const { id, status } = await pi.send({
    id: `round-${key}-${i}`,
    request: address,
    message: `${question}\nReply using answers. Include exact evidence if permitted.`,
  });
  requests.push({ address, name, id, atDispatch: status });
}
console.log(JSON.stringify({ question, requests }, null, 2));
