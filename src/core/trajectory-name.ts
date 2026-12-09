// A name as written to address a trajectory: surrounding whitespace and a leading @ are not part of it.
export const bareName = (name: string) => name.trim().replace(/^@/, "");

// The grammar of one name, without normalization or availability checks.
export const isNameWord = (name: string) => /^[\p{L}\p{N}_.-]+$/u.test(name);
export const isHumanName = (name: string) => name.toLowerCase() === "human";
