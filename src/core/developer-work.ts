import type { WorkObject } from "./work-object.ts";

// Match a whole candidate, then require its expansion to pass the same provider
// parser as a pasted address. Don't fish an ID out of a URL, path or larger key.
const prefixes = /(?:(?:gh|npm|pypi|crate|rfc|pep|arxiv):|CVE-|GHSA-)/i;
const start = new RegExp(`^${prefixes.source}`, "i");
export const developerPattern = new RegExp(
  String.raw`(?<=^|[\s('"“‘[{])(?:${prefixes.source})[\w@./+-]{1,512}(?<!\.)(?=[.,;:!?]*(?:$|[\s)'"”’\]}]))`,
  "gi",
);

// Scoped npm names have a leading @, independent of the @ before a version.
const packages = {
  npm: ["https://www.npmjs.com/package/", "/v/"],
  pypi: ["https://pypi.org/project/", "/"],
  crate: ["https://crates.io/crates/", "/"],
} as const;
function packageAddress(value: string) {
  const parts = /^(npm|pypi|crate):((?:@[\w.-]+\/)?[\w.-]+)(?:@(\d[\w.+-]*))?$/i.exec(value);
  if (!parts) return null;
  const family = parts[1]!.toLowerCase() as keyof typeof packages;
  const [base, separator] = packages[family];
  if (family !== "npm" && parts[2]!.includes("/")) return null;
  return base + parts[2] + (parts[3] ? separator + parts[3] : "");
}

const cve = /^CVE-(?:1999|20\d\d)-(?:\d{4}|[1-9]\d{4,})$/i;
export function developerAddress(value: string): string | null {
  if (value.length > 512 || !start.test(value)) return null;
  if (cve.test(value)) return `https://nvd.nist.gov/vuln/detail/${value}`;
  if (/^GHSA-[\w-]+$/i.test(value)) return `https://github.com/advisories/${value}`;
  if (/^gh:[\w.-]+\/[\w.-]+(?:\/[\w.-]+)*$/i.test(value)) return `https://github.com/${value.slice(3)}`;
  if (/^rfc:[1-9]\d{0,4}$/i.test(value)) return `https://www.rfc-editor.org/rfc/rfc${value.slice(4)}.html`;
  if (/^pep:\d{1,4}$/i.test(value)) return `https://peps.python.org/pep-${value.slice(4).padStart(4, "0")}/`;
  if (/^arxiv:\d{4}\.\d{4,5}(?:v[1-9]\d*)?$/i.test(value)) return `https://arxiv.org/abs/${value.slice(6)}`;
  return packageAddress(value);
}

function advisory(url: URL): WorkObject | null {
  const key =
    url.hostname === "nvd.nist.gov"
      ? /^\/vuln\/detail\/([^/]+)\/?$/.exec(url.pathname)?.[1]
      : url.pathname === "/CVERecord" && url.searchParams.getAll("id").length === 1
        ? url.searchParams.get("id")
        : null;
  if (!key || !cve.test(key)) return null;
  const label = key.toUpperCase();
  const id = `https://nvd.nist.gov/vuln/detail/${label}`;
  return { kind: "security", name: "NVD", label, id, url: id };
}
function rfc(url: URL): WorkObject | null {
  const number =
    url.hostname === "datatracker.ietf.org"
      ? /^\/doc\/(?:html\/)?rfc([1-9]\d{0,4})\/?$/.exec(url.pathname)?.[1]
      : /^\/(?:rfc|info)\/rfc([1-9]\d{0,4})(?:\.html|\.txt)?$/.exec(url.pathname)?.[1];
  if (!number) return null;
  const id = `https://www.rfc-editor.org/rfc/rfc${number}.html`;
  const anchor = /^#(?:section-\d+|appendix-[A-Z])(?:\.\d+)*$/.test(url.hash) ? url.hash : "";
  return { kind: "document", name: "RFC", label: number, id, url: id + anchor };
}
function pep(url: URL): WorkObject | null {
  const number = /^\/pep-(\d{4})\/?$/.exec(url.pathname)?.[1];
  if (!number) return null;
  const id = `https://peps.python.org/pep-${number}/`;
  return { kind: "document", name: "PEP", label: String(Number(number)), id, url: id };
}
function paper(url: URL): WorkObject | null {
  const label = /^\/(?:abs|pdf)\/(\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v[1-9]\d*)?)(?:\.pdf)?$/.exec(url.pathname)?.[1];
  if (!label) return null;
  const id = `https://arxiv.org/abs/${label}`;
  return { kind: "document", name: "arXiv", label, id, url: id };
}
function stack(url: URL): WorkObject | null {
  // /q and /a may carry the sharer's user id. Never retain it. Don't
  // conflate a specific answer with its parent question.
  const short = /^\/(q|a)\/([1-9]\d*)(?:\/\d+)?\/?$/.exec(url.pathname);
  const full = /^\/questions\/([1-9]\d*)(?:\/[\w-]+(?:\/([1-9]\d*))?)?\/?$/.exec(url.pathname);
  if (!short && !full) return null;
  const answer = short ? short[1] === "a" : !!full![2];
  const key = short ? short[2] : (full![2] ?? full![1]);
  const id = `https://stackoverflow.com/${answer ? "a" : "q"}/${key}`;
  const anchor = /^#(?:comment\d+_)?\d+$/.test(url.hash) ? url.hash : "";
  return {
    kind: "discussion",
    name: "Stack Overflow",
    label: `${answer ? "Answer" : "Question"} ${key}`,
    id,
    url: id + anchor,
  };
}
const readers = new Map([
  ["www.cve.org", advisory],
  ["nvd.nist.gov", advisory],
  ["www.rfc-editor.org", rfc],
  ["datatracker.ietf.org", rfc],
  ["peps.python.org", pep],
  ["arxiv.org", paper],
  ["stackoverflow.com", stack],
]);
export function developerWork(url: URL) {
  return readers.get(url.hostname)?.(url) ?? null;
}
