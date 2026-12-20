#!/bin/bash
# Disposable GitHub-hosted Linux VM only: creates real accounts, no SSH logins.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && -d /run/systemd/system ]]
repo=$PWD
cli=/usr/local/bin/apple-pi
hub=apple-pi-relay
peer=apple-pi-smoke
sudo install -m 755 dist/native/apple-pi "$cli"
sudo useradd --system --create-home --home-dir /var/lib/apple-pi-relay --shell /usr/sbin/nologin "$hub"
sudo useradd --create-home "$peer"
ctl() {
  sudo -u "$1" -H env XDG_RUNTIME_DIR="/run/user/$(id -u "$1")" systemctl --user "${@:2}"
}
# Authenticate with a separate invitation; a listening port alone is not enough.
visible() (
  cd "$repo"
  sudo -u "$hub" cat "/var/lib/apple-pi-relay/relay/invites/$peer-probe.json" | node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { WebSocket } from "ws";
    import { authorization } from "./src/network-link.ts";
    const peer = JSON.parse(readFileSync(0, "utf8"));
    const socket = new WebSocket(peer.url, {
      headers: { "x-apple-pi-peer": peer.id, Authorization: authorization(peer) },
    });
    setTimeout(() => process.exit(1), 3000).unref();
    socket.on("error", () => process.exit(1));
    socket.once("message", frame => {
      process.exit(JSON.parse(String(frame).slice(1)).some(p => p.id === "apple-pi-smoke-lab") ? 0 : 1);
    });'
)
connected() {
  for _ in {1..45}; do
    if ctl "$hub" is-active --quiet apple-pi-hub && ctl "$peer" is-active --quiet apple-pi && visible; then return; fi
    sleep 1
  done
  echo 'Host not in the authenticated relay snapshot' >&2
  return 1
}
diagnose() {
  sudo journalctl --no-pager -n 30 _SYSTEMD_USER_UNIT=apple-pi.service
  sudo journalctl --no-pager -n 30 _SYSTEMD_USER_UNIT=apple-pi-hub.service
}
trap diagnose ERR
cd /
sudo "$cli" network provision-users --host lab --defer-start "$peer"
sudo -Hu "$hub" "$cli" network team /var/lib/apple-pi-relay/relay --owner "$peer" probe
for user in "$hub" "$peer"; do
  [[ $(loginctl show-user "$user" -p Linger --value) == yes ]]
done
ctl "$peer" is-enabled apple-pi.service
ctl "$hub" is-enabled apple-pi-hub.service
sudo -Hu "$peer" "$cli" network check | grep -q apple-pi-smoke-lab
sudo -Hu "$peer" sh -c 'umask 077; cat > "$HOME/.config/apple-pi/service.env"' <<'ENV'
APPLE_PI_MODEL=openai/gpt-4o
OPENAI_API_KEY=smoke-not-a-key
ENV
# Queue the enabled dependencies of default.target, host first as can happen at boot.
# Do not tear down the runner's logind-managed user sessions to exercise the units.
ctl "$hub" stop apple-pi-hub
ctl "$peer" start default.target
for _ in {1..20}; do
  if ctl "$peer" is-active --quiet apple-pi; then break; fi
  sleep 1
done
ctl "$peer" is-active apple-pi
ctl "$hub" start default.target
connected
pid=$(ctl "$peer" show -p MainPID --value apple-pi)
sudo "$cli" network provision-users --host lab "$peer"
[[ $pid != 0 && $pid == "$(ctl "$peer" show -p MainPID --value apple-pi)" ]]
ctl "$hub" restart apple-pi-hub
connected
ctl "$peer" disable --now apple-pi
ctl "$hub" disable --now apple-pi-hub
sudo loginctl disable-linger "$peer"
sudo loginctl disable-linger "$hub"
sudo rm "$cli"
