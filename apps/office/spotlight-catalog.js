import { experiences, places, titles, mountain, coastStops } from "./places.js";
import { market, features, glasshouse, roomPoint, approachOf, sheetOf } from "./guide.js";
import { search } from "./spot-index.js";

// The menu is a snapshot. While the reader is choosing with the keyboard,
// a live update must not silently put a different destination under Return.
const descriptions = {
  bell: "Walk an island village, ring the carillon and compose a song for the music box.",
  voyage: "Steer Petrel through the islands or plot a course on the chart. Watch for whales offshore.",
  fishing: "Cast into the weed beds, sandbar or channel. Fill your catchbook and fish up bottles of ideas.",
  press: "Set type and design a poster at Saltworks Press. Check a proof, then print to Photos for this visit.",
  telescope: "Climb the mountain to read the night sky through a brass telescope and trace idea constellations.",
  tea: "Brew mountain tea for two, sip by the window and read or write a letter.",
  herbarium: "Explore the collection of ideas in the Glasshouse.",
  cruise: "Board the Seto River Line boat at West Market. Watch the campus pass from the bow, cabin or stern.",
  wardrobe: "Step into the tailor shop at West Market. Pick an outfit, haircut and accessories for your avatar.",
  dispatch: "See who is running, waiting or idle, inspect recent work and draft a follow-up.",
  motion: "Animate a paper cutout film, score it with Bellflower music, and watch shared reels.",
  roundtable: "Read a group’s actual exchanges, take minutes and draft a follow-up together.",
  dive: "Swim through the reef at Sea Glass Atoll and photograph marine life for your field guide.",
  switchboard: "Trace work between people and follow up on a handoff at the patch panel in the Observatory.",
  bindery: "Make an illustrated book from notes and clippings, or read a volume from the shared shelf.",
  study: "Compare two sources or editions. Gather exact passages and draft a question.",
  theatre: "Make a slide show from your bag and photos. Present a talk or read a shared edition.",
  chalk: "Arrange evidence and draw connections on a whiteboard before sharing it.",
  coffee: "Visit the café counter to choose a coffee and prepare a drink.",
  vinyl: "Browse the record sleeves, choose a side and listen to music while you work.",
  deliberation: "Follow a question from its proposal to the exact decision, with the evidence alongside.",
  lightbox: "Compare images and inspect the details of work on display.",
  replay: "Rewind the workspace timeline to see when work, messages and decisions crossed paths.",
  camera: "Frame a photograph on campus, then develop it in the darkroom.",
  darkroom: "Develop a photograph from this visit and make a print.",
  gazette: "Read the campus newspaper at the riverside newsstand.",
  post: "Follow correspondence through the post office.",
};
export const fold = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").replaceAll("’", "'").toLowerCase();
function index(row) {
  return {
    ...row,
    name: fold(row.title),
    tags: fold([row.label, row.subtitle, row.key, row.point && row.title.replace(/[’']/g, "")].join(" ")),
    prose: fold(row.body || ""),
  };
}
function campus() {
  const rows = [...places, ...market, glasshouse, ...mountain, ...coastStops].map((point) =>
    index({
      key: `place:${point.name}`,
      type: "campus",
      title: point.name,
      point,
      approach: approachOf(point),
      label: point.tag ? "West Market" : point.short ? sheetOf(point).name : "Place",
      subtitle: point.hint,
      body: features[point.id] || point.hint,
    }),
  );
  for (const [kind, item] of Object.entries(experiences)) {
    const point = roomPoint(kind);
    rows.push(
      index({
        key: `experience:${kind}`,
        type: "campus",
        title: item.label,
        point,
        kind,
        label: "Experience",
        subtitle: point.name,
        body: descriptions[kind] ?? point.hint,
        shortcut: item.key,
        approach: approachOf(point, kind),
      }),
    );
  }
  return rows;
}
function person(api, agent) {
  const desk = api.getDesk(agent.id);
  const subtitle = [agent.state, desk >= 0 && `Desk ${desk + 1}`].filter(Boolean).join(" · ");
  const card = {
    kind: "people",
    ref: `agent:${agent.id}`,
    title: agent.name,
    subtitle,
    body: agent.activity ? `Last recorded tool: ${agent.activity}` : "",
    agents: [agent.id],
  };
  return index({ ...card, card, key: card.ref, type: "people", label: "Agent", id: agent.id, desk });
}
function paper(card) {
  const body = [card.note && `Table note: ${card.note}`, card.body].filter(Boolean).join("\n\n");
  return index({
    key: card.ref,
    type: "papers",
    title: card.title || card.ref,
    subtitle: card.subtitle,
    label: titles[card.kind] ?? card.kind,
    body,
    card,
  });
}
export function catalog(api) {
  const people = Array.from(api.getPeople().values(), (a) => person(api, a));
  const landmarks = campus();
  const papers = new Map();
  for (const [kind, cards] of Object.entries(api.getData())) {
    if (!Array.isArray(cards) || ["people", "agents", "gallery", "meeting"].includes(kind)) continue;
    for (const card of cards) if (card.ref) papers.set(card.ref, paper(card));
  }
  const pins = places.flatMap((p) => api.getPins(p.id)).map(paper);
  const bag = api.getBag().map(paper);
  const area = api.locationName();
  const here = landmarks.filter((r) => r.kind && (r.point.name === area || (r.point.tag && area === "West Market")));
  const records = [...papers.values()];
  return { people, landmarks, records, pins, bag, here };
}

function rank(row, query, words) {
  if (row.name === query || fold(row.key) === query) return row.kind ? 1001 : 1000;
  if (row.name.startsWith(query)) return 800;
  if (row.name.includes(query)) return 700;
  if (row.tags.includes(query)) return 600;
  if (words.every((w) => row.name.includes(w) || row.tags.includes(w))) return 500;
  if (row.prose.includes(query)) return 300;
  if (words.every((w) => row.name.includes(w) || row.tags.includes(w) || row.prose.includes(w))) return 100;
  return 0;
}
function filter(items, query) {
  if (!query) return items;
  // Never offer task:240 for a pasted task:24 while the exact lookup is
  // pending. Names and unversioned addresses can still resolve via history.
  if (/^(?:[a-z]+:\d+(?:@\d+)?|entry:[^/\s]+\/\S+|state:workspace\/ideas\/\S+)$/.test(query))
    return items.filter((row) => row.key === query);
  const q = fold(query),
    words = q.split(/\s+/);
  return items
    .map((row) => ({ row, score: rank(row, q, words) }))
    .filter((m) => m.score)
    .sort((a, b) => b.score - a.score)
    .map((m) => m.row);
}
function groups({ people, landmarks, records, pins, bag, here }, scope, recent, query) {
  switch (scope) {
    case "History":
      return [];
    case "People":
      return [["Directory", people]];
    case "Campus":
      if (query) return [["Campus", landmarks]];
      return [
        ["Things to do", landmarks.filter((r) => r.kind)],
        ["Places", landmarks.filter((r) => !r.kind)],
      ];
    case "Papers":
      if (query) return [["Papers", [...records, ...pins]]];
      return [
        ["On the shelves", records],
        ["On the tables", pins],
      ];
    case "Bag":
      return [["Carried this visit", bag]];
  }
  const all = [...people, ...landmarks, ...records, ...pins, ...bag];
  if (query) return [["On campus", all]];
  return [
    ["Recently opened", recent.map((key) => all.find((r) => r.key === key)).filter(Boolean)],
    ["Nearby", here],
    ["In your bag", bag.slice(0, 3)],
    ["People", people.slice(0, 4)],
    ["Explore", landmarks],
    ["On the shelves", records.slice(0, 8)],
  ];
}
export function results(data, scope, query, recent) {
  const seen = new Set(),
    rows = [];
  for (const [section, entries] of groups(data, scope, recent, query)) {
    for (const row of filter(entries, query)) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      rows.push({ ...row, section });
    }
  }
  return rows;
}

// A stale read can finish, but can't repaint a new search. At most one read
// in flight, and only the latest settled query waits behind it.
export function archive(accept) {
  let timer,
    generation = 0,
    busy = false,
    pending;
  async function run() {
    if (busy || !pending) return;
    const { query, version } = pending;
    busy = true;
    pending = null;
    try {
      const cards = await search(query);
      if (version === generation) accept(cards.map((card) => ({ ...paper(card), section: "Workspace history" })));
    } catch {
      if (version === generation) accept([], "History unavailable");
    } finally {
      busy = false;
      void run();
    }
  }
  return (query) => {
    clearTimeout(timer);
    pending = null;
    const version = ++generation;
    if (!query) return;
    timer = setTimeout(() => {
      pending = { query, version };
      void run();
    }, 275);
  };
}
