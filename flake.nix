{
  description = "Apple Pi browser host and CLI";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs = { nixpkgs, ... }:
    let
      inherit (nixpkgs) lib;
      forSystems = lib.genAttrs [
        "aarch64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      source = files: lib.fileset.toSource {
        root = ./.;
        fileset = lib.fileset.unions files;
      };
      version = (lib.importJSON ./package.json).version;
    in {
      packages = forSystems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          hub = pkgs.rustPlatform.buildRustPackage {
            pname = "apple-pi-hub";
            inherit version;
            src = source [ ./hub/Cargo.toml ./hub/Cargo.lock ./hub/src ];
            sourceRoot = "source/hub";
            cargoLock.lockFile = ./hub/Cargo.lock;
            # Relay integration tests open sockets, unavailable in the build sandbox.
            doCheck = false;
          };
          apple-pi = pkgs.buildNpmPackage {
            pname = "apple-pi";
            inherit version;
            src = source [ ./package.json ./package-lock.json ./bin ./extensions ./scripts ./src ];
            nodejs = pkgs.nodejs_26;
            npmDepsHash = "sha256-ElBEUBvPD2fSpat3cX2EIYSjxFUqeUp9JN0DfMhBbh8=";
            npmInstallFlags = [ "--omit=dev" ];
            dontNpmPrune = true;
            npmRebuildFlags = [ "node-pty" ];
            env.npm_config_build_from_source = "true";
            nativeBuildInputs = [ pkgs.makeWrapper ];
            postBuild = ''
              npm run build:runtime
            '';
            installPhase = ''
              runHook preInstall
              app="$out/lib/apple-pi"
              mkdir -p "$app" "$out/bin"
              cp -r bin dist extensions src node_modules package.json "$app/"
              ln -s ${hub}/bin/apple-pi-hub "$app/dist/runtime/hub-$(node -p 'process.platform + "-" + process.arch')"
              makeWrapper ${pkgs.nodejs_26}/bin/node "$out/bin/apple-pi" \
                --add-flags "$app/bin/apple-pi.js" \
                --prefix PATH : ${lib.makeBinPath [ pkgs.nodejs_26 pkgs.bash ]}
              runHook postInstall
            '';
            doInstallCheck = true;
            installCheckPhase = ''
              test "$("$out/bin/apple-pi" --version)" = '${version}'
              "$out/bin/apple-pi" network --help | grep -F 'Usage: apple-pi network '
              echo '{"root":"a","elements":{"a":{"type":"Text","props":{"text":"ok"}}}}' > view.json
              "$out/bin/apple-pi" check-view view.json
              cd "$out/lib/apple-pi"
              test -s dist/ui/app.js
              node -e 'require("node-pty")'
            '';
            meta.mainProgram = "apple-pi";
          };
        in {
          inherit apple-pi;
          default = apple-pi;
        });
    };
}
