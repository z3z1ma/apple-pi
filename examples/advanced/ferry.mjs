// Run only in a workspace where you want an example task and its four pages.
import { main as studio } from "./studio/app.mjs";
import { main as inquiry } from "./inquiry/app.mjs";
import { main as observatory } from "./observatory/app.mjs";
import { main as undertaking } from "./undertaking/app.mjs";
import { openPage } from "./page.mjs";

const { id: task } = await pi.task_create({ title: "Can the ferry show this sign? · example" });
console.log({ task });

const sign = (id, sample) =>
  studio(pi, { task, action: "candidate", id, title: sample, idea: "Show the gate and final boarding time.", sample });
const first = await sign("arrow", "Pier B → 09:10!");
const other = await sign("plain", "Pier B > 09:10!");
const inquire = (args) => inquiry(pi, { task, question: "packet", ...args });
await inquire({ action: "ask", text: "Why might equally long signs behave differently?" });
await inquire({ action: "explain", id: "count", text: "The display limit counts characters." });
await inquire({ action: "explain", id: "wire", text: "The display limit counts UTF-8 bytes." });
await inquire({
  action: "experiment",
  id: "encode",
  text: "Compare predicted packet lengths.",
  method: "Change only the arrow. Encode each string with TextEncoder.",
  predictions: { count: "Same length", wire: "The arrow needs two more bytes" },
});
const packets = (args) => observatory(pi, { task, stream: "packet", ...args });
const model = await packets({ action: "stream", unit: "bytes", title: "Sign packet", max: 16 });
async function measure(candidate) {
  const { current } = await pi.state({ ref: candidate.ref });
  const { sample } = current.value;
  return packets({
    action: "sample",
    reading: new TextEncoder().encode(sample).length,
    note: sample,
    refs: [current.ref],
    expected: [current.ref, model.ref],
  });
}
const a = await measure(first),
  b = await measure(other);
const evidence = await inquire({
  action: "observe",
  id: "sizes",
  experiment: "encode",
  text: `Arrow: ${a.value.reading} bytes. Plain: ${b.value.reading} bytes.`,
  refs: [a.ref, b.ref],
});
await inquire({
  action: "interpret",
  observation: "sizes",
  explanation: "wire",
  effect: "supports",
  text: "Encoding explains the difference. We have not tested a physical display.",
});
const publish = (args) => undertaking(pi, { task, action: "publish", ...args });
const plan = await publish({
  kind: "plan",
  id: "sign",
  title: "Prototype the plain sign at 16 bytes",
  refs: [evidence.ref],
});
await publish({
  kind: "dissent",
  id: "readability",
  title: "Fitting the packet says nothing about readability at a distance.",
  target: plan.ref,
});
await packets({
  action: "stream",
  max: 14,
  expected: model.revision,
  note: "What if two bytes are reserved for framing?",
});
console.log((await undertaking(pi, { task, action: "inspect", ref: plan.ref })).record.changed);
for (const name of ["studio", "inquiry", "observatory", "undertaking"]) {
  await openPage(pi, name, { task, action: "open" });
}
console.log(`Open task:${task} to explore the four instruments.`);
