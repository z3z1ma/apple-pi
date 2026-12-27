// Two readings of the same experiment: seek disagreement before testing,
// seek complementary strengths afterwards. Never silently drop a missing test.
const [mode, id, round, number] = process.argv.slice(2);
const task = Number(id);
const minimum = Number(number);
const forecast = mode === "forecast";
if (
  (!forecast && mode !== "coverage") ||
  !Number.isSafeInteger(task) ||
  task < 1 ||
  !round ||
  round.length > 128 ||
  !/^[\w-]+$/.test(round) ||
  !Number.isInteger(minimum) ||
  minimum < 2 ||
  minimum > 64
)
  throw Error("cross.mjs forecast|coverage TASK ROUND MINIMUM (2–64)");

// Only the first value counts, even after a rewrite or removal. In forecast
// mode accept only slots named after their host-attributed writer.
const prefix = `${mode}/${round}/`;
const params = [`task:${task}`, prefix, prefix, Number(forecast), prefix];
const first = `WITH first AS (
  SELECT min(id) AS revision FROM state_events
  WHERE scope=? AND substr(key,1,length(?))=? AND value IS NOT NULL
    AND (NOT ? OR key=?||changed_by)
  GROUP BY key
)`;
const { rows } = await pi.introspect({
  query: `${first} SELECT ref, value FROM first JOIN state_events e ON e.id=first.revision ORDER BY first.revision LIMIT 65`,
  params,
});
if (rows.length > 64) throw Error("This sketch is for small groups. Split the round.");

function validMap(map, tests) {
  if (!map || typeof map !== "object" || Array.isArray(map)) return false;
  if (tests.length < 1 || tests.length > 256 || Object.keys(map).length !== tests.length) return false;
  return tests.every((test) => {
    if (!Object.hasOwn(map, test)) return false;
    const outcome = map[test];
    return forecast ? typeof outcome === "string" && outcome.trim().length > 0 : ["pass", "fail"].includes(outcome);
  });
}

function compare() {
  if (rows.length < minimum) {
    const query = { sql: `${first} SELECT count(revision) AS n FROM first HAVING n>=?`, params: [...params, minimum] };
    return { submitted: rows.length, select: { events: [{ query }], timeout_ms: 600000 } };
  }
  const values = rows.map(([, json]) => JSON.parse(json));
  const tests = Object.keys(values[0] ?? {}).sort();
  for (const [i, map] of values.entries()) {
    if (!validMap(map, tests))
      throw Error(`Need 1–256 identical tests and explicit outcomes. Check ${rows[0][0]} and ${rows[i][0]}.`);
  }
  const refs = rows.map(([ref]) => ref);
  return forecast ? rankProbes(refs, tests, values) : pairCandidates(refs, tests, values);
}

function rankProbes(refs, tests, values) {
  const probes = tests.map((test) => {
    const outcomes = values.map((v) => v[test]);
    let separated = 0;
    for (const [i, a] of outcomes.entries()) {
      for (const b of outcomes.slice(i + 1)) {
        if (a !== b) separated++;
      }
    }
    return { test, separated, outcomes };
  });
  return { refs, probes: probes.sort((a, b) => b.separated - a.separated) };
}

function pairCandidates(refs, tests, values) {
  // Prefer pairs that cover more, then pairs with more to teach one another.
  const pairs = [];
  for (const [i, a] of values.entries()) {
    for (let j = i + 1; j < values.length; j++) {
      const b = values[j];
      const misses = tests.filter((t) => a[t] === "fail" && b[t] === "fail").length;
      const differences = tests.filter((t) => a[t] !== b[t]).length;
      pairs.push({ i, j, misses, differences });
    }
  }
  pairs.sort((a, b) => a.misses - b.misses || b.differences - a.differences);
  const { i, j, misses, differences } = pairs[0];
  const single = Math.min(...values.map((v) => tests.filter((t) => v[t] === "fail").length));
  const only = (x, y) => tests.filter((t) => values[x][t] === "pass" && values[y][t] === "fail");
  return {
    refs,
    gainOverBestSingle: single - misses,
    parentA: refs[i],
    parentB: refs[j],
    onlyA: only(i, j),
    onlyB: only(j, i),
    neither: tests.filter((t) => values[i][t] === "fail" && values[j][t] === "fail"),
    tiedPairs: pairs.filter((p) => p.misses === misses && p.differences === differences).length,
  };
}
console.log(JSON.stringify(compare()));
