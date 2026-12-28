// The destination host receives the app identity even over an owner tunnel,
// which carries paths but not arbitrary headers. An older host sees an unknown
// route, never an ordinary request made as the person who opened the app.
export const appFetchRoute = /^\/api\/apps\/fetch\/([^/]+)(\/api\/.*)$/;

export function apiTarget(pathname: string) {
  return appFetchRoute.exec(pathname)?.[2] ?? pathname;
}

export function appFetchPath(
  { path, revision, task }: { path: string; revision: string; task?: number | undefined },
  url: URL,
) {
  const app = encodeURIComponent(JSON.stringify({ path, revision, task }));
  return `/api/apps/fetch/${app}${url.pathname}${url.search}`;
}
