import type { WorkObject } from "./work-object.ts";

// Registry pages, not download URLs or general documentation. Capture the
// coordinate and optional release. Keep releases in the identity, not a tab:
// the same dependency at two pins can be two different pieces of evidence.
interface Registry {
  name: string;
  normalize?: (path: string) => string;
  path: RegExp;
  tab?: RegExp;
  anchor?: RegExp;
}

const semver = /\d+\.\d+\.\d+(?:-[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?/;
// Normalized PyPI release paths (epoch, pre/post/dev releases and local builds).
const pythonRelease =
  /(?:\d+!)?\d+(?:\.\d+)*(?:[._-]?(?:a|b|rc)[._-]?\d+)?(?:\.post\d+)?(?:\.dev\d+)?(?:\+[a-z0-9]+(?:\.[a-z0-9]+)*)?/;

const maven: Registry = {
  name: "Maven",
  path: /^\/artifact\/([\w-]+(?:\.[\w-]+)*\/[\w-]+(?:\.[\w-]+)*)(?:\/(?<version>\d[\w.+-]*))?$/,
};

const registries = new Map<string, Registry>([
  [
    "www.npmjs.com",
    {
      name: "npm",
      normalize: (path) => path.replace(/^\/package\/(?:@|%40)([\w.~-]+)(?:\/|%2[fF])/, "/package/@$1/"),
      path: new RegExp(
        String.raw`^/package/((?:@[a-z0-9~-][a-z0-9._~-]*/)?[a-z0-9~-][a-z0-9._~-]*)(?:/v/(?<version>${semver.source}))?$`,
      ),
      tab: /^\?activeTab=(?:readme|code|dependencies|dependents|versions)$/,
    },
  ],
  [
    "pypi.org",
    {
      name: "PyPI",
      // PEP 503 equivalence applies to the project, not its version.
      normalize: (path) => path.replace(/^\/project\/[^/]+/, (s) => s.toLowerCase().replace(/[._-]+/g, "-")),
      path: new RegExp(`^/project/([a-z0-9]+(?:-[a-z0-9]+)*)(?:/(?<version>${pythonRelease.source}))?$`),
      anchor: /^#(?:description|history|files)$/,
    },
  ],
  [
    "crates.io",
    {
      name: "crates.io",
      path: new RegExp(
        String.raw`^/crates/([a-zA-Z][\w-]*)(?:/(?<version>${semver.source}))?(?<view>/(?:versions|dependencies|dependents|features))?$`,
      ),
    },
  ],
  [
    "www.nuget.org",
    {
      name: "NuGet",
      normalize: (path) => path.replace(/^\/packages\/[^/]+/i, (s) => s.toLowerCase()),
      path: /^\/packages\/([\w-]+(?:\.[\w-]+)*)(?:\/(?<version>\d[\w.+-]*))?$/,
      anchor: /^#(?:readme|dependencies|versions|supportedframeworks)-body-tab$/,
    },
  ],
  [
    "rubygems.org",
    {
      name: "RubyGems",
      path: /^\/gems\/([\w-]+(?:\.[\w-]+)*)(?:\/versions\/(?<version>\d[\w.-]*))?$/,
    },
  ],
  ["central.sonatype.com", maven],
  ["mvnrepository.com", maven],
  [
    "pkg.go.dev",
    {
      name: "Go",
      // The version belongs to the module, which may precede a subpackage.
      path: /^\/((?:[a-z0-9-]+\.)+[a-z]+(?:\/[\w-][\w.~-]*)+(?:@v\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+incompatible)?(?:\/[\w-][\w.~-]*)*)?)$/,
      tab: /^\?tab=(?:doc|versions|licenses|imports|importedby)$/,
    },
  ],
  [
    "hub.docker.com",
    {
      name: "Docker Hub",
      path: /^\/((?:_|r\/[a-z0-9][a-z0-9_-]*)\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*)(?<view>\/tags)?$/,
    },
  ],
]);

function packagePage(host: string, registry: Registry, url: URL, match: RegExpExecArray): WorkObject {
  const { version, view = "" } = match.groups ?? {};
  const id = `https://${host}${match[0].slice(0, match[0].length - view.length)}`;
  const label = version ? `${match[1]}@${version}` : match[1]!;
  const tab = registry.tab?.test(url.search) ? url.search : "";
  const anchor = registry.anchor?.test(url.hash) ? url.hash : "";
  return { kind: "package", name: registry.name, id, label, url: id + view + tab + anchor };
}

export function packageWork(url: URL): WorkObject | null {
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/^(npmjs\.com|nuget\.org)$/, "www.$1");
  const registry = registries.get(host);
  if (!registry) return null;
  const path = url.pathname.replace(/\/$/, "");
  const match = registry.path.exec(registry.normalize?.(path) ?? path);
  return match ? packagePage(host, registry, url, match) : null;
}
