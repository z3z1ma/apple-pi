import type { deviceRegistry } from "./device-registry.ts";
import { type hostListeners, MobileAccessError } from "./host-listeners.ts";
import { refuse } from "./server-http.ts";
import { createPublicOrigin } from "./tailscale.ts";

type Listeners = Awaited<ReturnType<typeof hostListeners>>;

// The managed address is live state, not a discovery result. Never cache a
// private origin in the proxy resolver: turning access off must withdraw it.
export function deviceAccess(
  listeners: Listeners,
  explicit: string | undefined,
  devices: ReturnType<typeof deviceRegistry>,
) {
  const proxy = createPublicOrigin(explicit, listeners.port, listeners.managed ? undefined : listeners.fallback);
  function selected() {
    return !!(listeners.managed || listeners.savedBind);
  }
  async function refresh() {
    if (selected()) return listeners.managed?.origin;
    const found = await proxy.refresh();
    return selected() ? listeners.managed?.origin : found;
  }
  async function update(bind: string | null) {
    try {
      await listeners.configure(bind);
    } catch (error) {
      return refuse(409, error instanceof MobileAccessError ? error.message : "Could not update mobile access.");
    }
  }
  let changing = false;
  async function configure(bind: string | null) {
    if (!listeners.mobile()) return refuse(409, "Mobile access is configured at startup.");
    if (changing) return refuse(409, "Mobile access is changing. Try again in a moment.");
    changing = true;
    const previous = listeners.managed?.origin;
    try {
      if (bind && !selected() && (await proxy.refresh()))
        return refuse(409, "An HTTPS address is already available. Refresh to pair.");
      await update(bind);
      return { ok: true };
    } finally {
      if (previous !== listeners.managed?.origin) devices.disconnect();
      changing = false;
    }
  }
  return { refresh, configure, mobile: () => listeners.mobile() };
}
