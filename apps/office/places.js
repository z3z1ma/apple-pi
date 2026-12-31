// Every physical object belongs to a stable local coordinate frame. South
// pavilions turn around their centres; positive local Z always faces the court.
export const places = [
  ["garden", "Courtyards", 0, 0, "Water garden · Crossing"],
  ["atelier", "Atelier", 0, -17, "Your team · Project board"],
  ["library", "Library", -24, -17, "Research · Direction · Archive"],
  ["ops", "Observatory", 24, -17, "Engineering · Live operations"],
  ["forum", "Forum", 0, 17, "Correspondence · Decisions"],
  ["cafe", "Café", -24, 17, "Coffee · Listening room"],
  ["gallery", "Gallery", 24, 17, "Apps · Design review"],
].map(([id, name, x, z, hint]) => ({ id, name, x, z, hint, yaw: z > 0 ? Math.PI : 0 }));
export const place = (id) => places.find((p) => p.id === id);
export function locate({ x, z }) {
  return places.find((p) => p.id !== "garden" && Math.abs(p.x - x) < 9 && Math.abs(p.z - z) < 7) ?? places[0];
}
export function relative(p, x, z) {
  const sign = p.yaw ? -1 : 1;
  return { x: (x - p.x) * sign, z: (z - p.z) * sign };
}
export function absolute(p, x, z) {
  const sign = p.yaw ? -1 : 1;
  return { x: p.x + x * sign, z: p.z + z * sign };
}
export const titles = {
  transcript: "Transcript",
  people: "Directory",
  agents: "Working now",
  work: "Work returned",
  archive: "Alumni",
  commands: "Command centre",
  usage: "Resources",
  hosts: "Hosts & peers",
  services: "Services",
  inbox: "Correspondence",
  decisions: "Decisions",
  ideas: "Ideas",
  direction: "Direction",
  observations: "Observations",
  apps: "Applications",
  artifacts: "Artifacts",
  gallery: "Exhibitions",
  meeting: "Meeting table",
  board: "Projects",
  table: "Shared collection",
};
export const experiences = {
  gazette: { key: "y", label: "Campus Gazette", place: "garden" },
  chalk: { key: "k", label: "Whiteboard", place: "atelier" },
  cruise: { key: "1", label: "Canal ferry", place: "garden" },
  wardrobe: { key: "2", label: "Wardrobe", place: "garden" },
  telescope: { key: "4", label: "Summit Telescope", place: "garden" },
  tea: { key: "5", label: "Mistfall Tea", place: "garden" },
  study: { key: "r", label: "Reading room", place: "library" },
  bindery: { key: "q", label: "Bindery", place: "library" },
  replay: { key: "t", label: "Flight recorder", place: "ops" },
  switchboard: {
    key: "3",
    label: "Switchboard",
    place: "ops",
    approach: { x: 19.8, z: -17.14, yaw: Math.PI, pitch: -0.11 },
  },
  deliberation: { key: "j", label: "Decision table", place: "forum" },
  coffee: { key: "u", label: "Coffee bar", place: "cafe" },
  herbarium: { key: "o", label: "Herbarium", place: "garden" },
  vinyl: { key: "f", label: "Record player", place: "cafe" },
  lightbox: { key: "g", label: "Lightbox", place: "gallery" },
  post: { key: "i", label: "Post office", place: "forum" },
  camera: { key: "x", label: "Camera", place: "garden" },
  darkroom: { key: "z", label: "Darkroom", place: "gallery" },
};

// Unlike the six editable halls, these are viewpoints on a trail. Each
// approach is on the visitor side, not the centre of the illustrated roof.
export const mountain = [
  {
    id: "gate",
    name: "North Gate",
    short: "Gate",
    x: 0,
    z: -36,
    yaw: 0,
    pitch: 0.15,
    hint: "Mountain · Behind the Atelier",
    label: [-24, -37],
  },
  {
    id: "falls",
    name: "Twin Veils",
    short: "Falls",
    x: 0,
    z: -58,
    yaw: 0,
    pitch: 0.38,
    hint: "Waterfall · Trail fork · 5 m up",
    label: [26, -49],
  },
  {
    id: "teahouse",
    name: "Mistfall Teahouse",
    short: "Teahouse",
    x: -24,
    z: -80,
    yaw: 0,
    pitch: 0.105,
    hint: "West trail · Tea for two & letters · 15 m up",
    label: [-53, -85],
  },
  {
    id: "ridge",
    name: "Ridge Crossing",
    short: "Ridge",
    x: 4,
    z: -103,
    yaw: -0.72,
    pitch: 0.19,
    hint: "High pass · Summit ascent · 23 m up",
    label: [-29, -112],
  },
  {
    id: "summit",
    name: "Summit Deck",
    short: "Summit",
    x: 24,
    z: -105.5,
    yaw: 0.05,
    pitch: 0.06,
    hint: "East trail · Stars & idea constellations · 30 m up",
    label: [52, -99],
  },
];
export function mountainAt({ x, z }) {
  if (z > -34 || (z >= -38 && Math.abs(x) > 4)) return;
  const [gate, falls, tea, ridge, summit] = mountain;
  if (z > -48) return gate;
  if (z > -62) return falls;
  if (z < -94 && x < 15) return ridge;
  return x < 0 ? tea : summit;
}
export function mountainName(point) {
  const p = mountainAt(point);
  if (!p) return;
  if (p.id === "teahouse" && point.z > -78) return "Teahouse trail";
  if (p.id === "summit" && point.z > -100) return "Summit trail";
  return p.name;
}
