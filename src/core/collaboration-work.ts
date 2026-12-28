import type { WorkObject } from "./work-object.ts";

// Titles and sharing parameters can change without changing the object. Only
// reconstruct locations we understand; opaque provider keys are case sensitive.
function object(kind: WorkObject["kind"], name: string, label: string, id: string, location = ""): WorkObject {
  return { kind, name, label, id, url: id + location };
}

export function collaborationWork(url: URL): WorkObject | null {
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  switch (url.hostname) {
    case "linear.app":
      return linear(url);
    case "figma.com":
    case "www.figma.com":
      return figma(url);
    case "docs.google.com":
      return google(url);
    case "trello.com":
      return trello(url);
    default:
      return workspace(url);
  }
}

function linear(url: URL) {
  const path = /^\/([a-z0-9][a-z0-9-]*)\/issue\/([a-z][a-z0-9]*-[1-9]\d*)(?:\/[^/]+)?\/?$/i.exec(url.pathname);
  if (!path) return null;
  const team = path[1]!;
  const key = path[2]!.toUpperCase();
  const comment = /^#comment-[\da-f]{8,32}$/i.test(url.hash) ? url.hash : "";
  return object("issue", "Linear", `${team} · ${key}`, `${url.origin}/${team}/issue/${key}`, comment);
}

function brief(key: string) {
  return key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-4)}` : key;
}

function figma(url: URL) {
  const path = /^\/(design|file|board|proto)\/([a-zA-Z0-9]{10,128})(?:\/[^/]+)?\/?$/.exec(url.pathname);
  if (!path) return null;
  const route = path[1] === "file" ? "design" : path[1];
  const key = path[2]!;
  const node = url.searchParams.get("node-id");
  const location = node && /^\d+[:-]\d+$/.test(node) ? `?node-id=${node.replace(":", "-")}` : "";
  return object("design", "Figma", brief(key), `https://www.figma.com/${route}/${key}`, location);
}

function google(url: URL) {
  const path =
    /^\/(document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([\w-]{10,128})(?:\/(?:edit|view|preview|present))?\/?$/.exec(
      url.pathname,
    );
  if (!path) return null;
  const route = path[1]!;
  const key = path[2]!;
  const id = `${url.origin}/${route}/d/${key}`;
  if (route === "spreadsheets") return object("document", "Google Sheets", brief(key), id, sheetLocation(url));
  if (route === "presentation") {
    const slide = /^#slide=id\.[\w-]+$/.test(url.hash) ? url.hash : "";
    return object("document", "Google Slides", brief(key), id, slide);
  }
  const tab = url.searchParams.get("tab");
  const location = tab && /^t\.[a-z0-9]+$/.test(tab) ? `?tab=${tab}` : "";
  const section = /^#(?:heading=h|bookmark=id)\.[a-z0-9]+$/.test(url.hash) ? url.hash : "";
  return object("document", "Google Docs", brief(key), id, location + section);
}

function sheetLocation(url: URL) {
  const hash = new URLSearchParams(url.hash.slice(1));
  const gid = hash.get("gid") ?? url.searchParams.get("gid");
  if (!gid || !/^\d+$/.test(gid)) return "";
  const range = hash.get("range") ?? url.searchParams.get("range");
  return `#gid=${gid}` + (range && /^[A-Z]{1,3}\d+(?::[A-Z]{1,3}\d+)?$/.test(range) ? `&range=${range}` : "");
}

function trello(url: URL) {
  const path = /^\/([bc])\/([A-Za-z0-9]{8})(?:\/[^/]+)?\/?$/.exec(url.pathname);
  if (!path) return null;
  const card = path[1] === "c";
  const key = path[2]!;
  const comment = card && /^#comment-[a-f\d]{24}$/.test(url.hash) ? url.hash : "";
  return object(
    card ? "issue" : "project",
    "Trello",
    `${card ? "Card" : "Board"} ${key}`,
    `${url.origin}/${path[1]}/${key}`,
    comment,
  );
}

function workspace(url: URL) {
  if (/^(?:www\.)?notion\.so$/.test(url.hostname)) return notion(url, "https://www.notion.so", "");
  if (url.hostname === "sentry.io") return legacySentry(url);
  const site = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.(sentry\.io|pagerduty\.com|notion\.site)$/.exec(url.hostname);
  if (!site) return null;
  const tenant = site[1]!;
  if (site[2] === "notion.site") return notion(url, url.origin, `${tenant} · `);
  if (site[2] === "sentry.io") {
    const issue = /^\/issues\/([1-9]\d*)\/?$/.exec(url.pathname)?.[1];
    return issue ? sentry(tenant, issue) : null;
  }
  const key = /^\/incidents\/([1-9]\d*|[A-Z][A-Z0-9]{6,31})\/?$/.exec(url.pathname)?.[1];
  return key ? object("incident", "PagerDuty", `${tenant} · ${key}`, `${url.origin}/incidents/${key}`) : null;
}

function legacySentry(url: URL) {
  // Here the tenant comes from the path, not an already parsed host.
  const path = /^\/organizations\/((?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\/issues\/([1-9]\d*)\/?$/.exec(
    url.pathname,
  );
  return path ? sentry(path[1]!, path[2]!) : null;
}

function sentry(tenant: string, key: string) {
  return object("issue", "Sentry", `${tenant} · #${key}`, `https://${tenant}.sentry.io/issues/${key}/`);
}

function notion(url: URL, origin: string, prefix: string) {
  const page = /^\/(?:[\w-]+\/)?(?:[^/]+-)?([a-f\d]{32})\/?$/i.exec(url.pathname)?.[1]?.toLowerCase();
  if (!page) return null;
  // A database link can open a particular page over the database.
  const overlay = url.searchParams.getAll("p");
  const key = overlay[0]?.toLowerCase() ?? page;
  if (overlay.length > 1 || !/^[a-f\d]{32}$/.test(key)) return null;
  const block = /^#[a-f\d]{32}$/i.test(url.hash) ? url.hash.toLowerCase() : "";
  return object("document", "Notion", prefix + brief(key), `${origin}/${key}`, block);
}
