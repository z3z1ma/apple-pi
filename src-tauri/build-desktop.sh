#!/bin/sh
# Compatibility entry point; the npm script also works without a POSIX shell.
set -eu
cd "$(dirname "$0")/.."
exec npm run build:desktop
