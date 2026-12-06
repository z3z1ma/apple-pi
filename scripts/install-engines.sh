#!/bin/sh
# Installs the verify engines into .engines/ (git-ignored). Needs java 17+ on PATH.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .engines
cd .engines
curl -fsSLO https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar
curl -fsSLO https://github.com/AlloyTools/org.alloytools.alloy/releases/download/v6.2.0/org.alloytools.alloy.dist.jar
rm -rf apalache && mkdir apalache
curl -fsSL https://github.com/apalache-mc/apalache/releases/download/v0.63.0/apalache-0.63.0.tgz | tar xz --strip-components=1 -C apalache
curl -fsSL https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh | ELAN_HOME="$PWD/elan" sh -s -- -y --no-modify-path --default-toolchain stable
cat <<MSG
Engines installed. To use them:
  export TLA2TOOLS_JAR=$PWD/tla2tools.jar ALLOY_JAR=$PWD/org.alloytools.alloy.dist.jar ELAN_HOME=$PWD/elan
  export PATH=$PWD/apalache/bin:$PWD/elan/bin:\$PATH
MSG
