// A name as written to address a trajectory: surrounding whitespace and a leading @ are not part of it.
export const bareName = (name: string) => name.trim().replace(/^@/, "");

// The grammar of one name, without normalization or availability checks.
export const isNameWord = (name: string) => /^[\p{L}\p{N}_.-]+$/u.test(name);
export const isHumanName = (name: string) => name.toLowerCase() === "human";

/** Internal presentation name of an ordinary fork opened as a Side-Thread. */
export const isSideThreadName = (name: string) => /^Side-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(name);

// Reserve the UUID namespace for stable agent identities, not reusable names.
export const isAgentId = (value: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
