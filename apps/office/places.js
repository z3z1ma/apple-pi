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
