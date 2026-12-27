// The reader is also embedded in the instrument. Keep host access out of it.
export function inquiryId(value, field) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value))
    throw new Error(`${field} needs a short ID: 1–80 letters, digits, _ or -, starting with a letter or digit.`);
  return value;
}

function inquiryText(s, field) {
  if (typeof s !== "string" || !s.trim() || s.includes("\0") || !s.isWellFormed())
    throw new Error(`Supply nonblank ${field}.`);
}

// Each event kind declares its own fields and the typed edges to pin.
const inquiryKinds = {
  ask: {
    fields: [],
    check(v) {
      if (v.id !== v.question) throw new Error("The question is its own ID; omit id for ask.");
    },
  },
  explain: {
    fields: ["falsifier"],
    check(v) {
      if (v.falsifier !== undefined) inquiryText(v.falsifier, "falsifier");
    },
  },
  experiment: {
    fields: ["method", "predictions"],
    check(v, edges) {
      inquiryText(v.method, "method");
      if (
        !v.predictions ||
        typeof v.predictions !== "object" ||
        Array.isArray(v.predictions) ||
        !Object.keys(v.predictions).length
      )
        throw new Error("Supply predictions as {explanationID: 'expected observation', ...}.");
      for (const [id, prediction] of Object.entries(v.predictions)) {
        inquiryText(prediction, `prediction for ${id}`);
        edges.set(inquiryId(id, "prediction key"), "explain");
      }
    },
  },
  observe: {
    fields: ["experiment"],
    check(v, edges) {
      if (v.experiment !== undefined) edges.set(inquiryId(v.experiment, "experiment"), "experiment");
    },
  },
  interpret: {
    fields: ["observation", "explanation", "effect"],
    check(v, edges) {
      if (!["supports", "challenges", "unclear"].includes(v.effect))
        throw new Error("effect must be supports, challenges or unclear.");
      edges.set(inquiryId(v.observation, "observation"), "observe");
      if (v.observation === v.explanation) throw new Error("An observation cannot be its own explanation.");
      edges.set(inquiryId(v.explanation, "explanation"), "explain");
    },
  },
  stance: {
    fields: ["explanation", "position", "basis"],
    check(v, edges) {
      if (!["favor", "doubt", "open"].includes(v.position)) throw new Error("position must be favor, doubt or open.");
      edges.set(inquiryId(v.explanation, "explanation"), "explain");
      if (!Array.isArray(v.basis) || !v.basis.length) throw new Error("Supply basis: [eventID, ...].");
      for (const id of v.basis) if (!edges.has(id)) edges.set(inquiryId(id, "basis"), null);
    },
  },
};

function inquiryHeader(value) {
  if (!value || typeof value.action !== "string" || !Object.hasOwn(inquiryKinds, value.action))
    throw new Error("Expected ask, explain, experiment, observe, interpret or stance.");
  const kind = inquiryKinds[value.action];
  const fields = ["action", "question", "id", "text", ...kind.fields];
  for (const key of Object.keys(value))
    if (!fields.includes(key)) throw new Error(`Unexpected ${value.action} field: ${key}.`);
  inquiryId(value.question, "question");
  inquiryId(value.id, "id");
  inquiryText(value.text, "text");
}

function inquiryEdges(value) {
  const edges = new Map();
  if (value.action !== "ask") edges.set(value.question, "ask");
  inquiryKinds[value.action].check(value, edges);
  return edges;
}

export function parents(value) {
  return [...inquiryEdges(value).keys()];
}

export function inquiryInputs(value, refs, find) {
  inquiryHeader(value);
  const inputs = [];
  for (const [id, required] of inquiryEdges(value)) {
    const parent = find(id);
    if (!parent || (required && parent.value.action !== required))
      throw new Error(`Expected ${required ?? "event"} '${id}' in ${value.question}.`);
    inputs.push(parent.ref);
  }
  if (value.action === "observe" && !refs.some((ref) => !inputs.includes(ref)))
    throw new Error("An observation needs refs to its source, not just the question or experiment.");
  return inputs;
}

export function ledger(states) {
  const events = [],
    detached = [],
    byKey = new Map();
  for (const state of [...states].sort((a, b) => a.revision - b.revision)) {
    try {
      const { value, refs, key } = state;
      const inputs = inquiryInputs(value, refs, (id) => byKey.get(`inquiry/${value.question}/${id}`));
      if (key !== `inquiry/${value.question}/${value.id}`) throw new Error("Event does not match its state key.");
      const missing = inputs.find((ref) => !refs.includes(ref));
      if (missing) throw new Error(`Missing current parent pin: ${missing}.`);
      byKey.set(key, state);
      events.push(state);
    } catch (error) {
      detached.push({ state, reason: error.message });
    }
  }
  return { events, detached };
}

// Resolve direct citations at the same state cut as the question.
export const inquiryAdvances = `SELECT i.source,i.input AS cited,CASE WHEN h.value IS NOT NULL THEN h.ref END AS current,h.id AS at
      FROM work_citations i JOIN state_events p ON p.ref=i.input
      JOIN state_events h ON h.id=(SELECT max(id) FROM state_events
        WHERE scope=p.scope AND key=p.key AND id<=?)
      WHERE i.source IN (SELECT value FROM json_each(?)) AND p.id<>h.id ORDER BY h.id DESC`;
