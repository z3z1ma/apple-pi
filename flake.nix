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
            doCheck = false;
          };
          apple-pi = pkgs.buildNpmPackage {
            pname = "apple-pi";
            inherit version;
            src = source [ ./package.json ./package-lock.json ./apps ./bin ./extensions ./scripts ./src ];
            nodejs = pkgs.nodejs_26;
            npmDeps = pkgs.importNpmLock { npmRoot = ./.; };
            npmConfigHook = pkgs.importNpmLock.npmConfigHook;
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
              cp -r apps bin dist extensions src node_modules package.json "$app/"
              platform=$(node -p 'process.platform + "-" + process.arch')
              ln -s ${hub}/bin/apple-pi-hub "$app/dist/runtime/hub-$platform"
              # Avoid stripping foreign binaries during fixup.
              for dir in "$app"/node_modules/everystate/native/*; do
                if [ "$(basename "$dir")" != "$platform" ]; then rm -rf "$dir"; fi
              done
              "$app/node_modules/everystate/native/$platform/everystate" -help >/dev/null
              makeWrapper ${pkgs.nodejs_26}/bin/node "$out/bin/apple-pi" \
                --add-flags "$app/bin/apple-pi.js" \
                --prefix PATH : ${lib.makeBinPath [ pkgs.nodejs_26 pkgs.bash ]}
              runHook postInstall
            '';
            meta.mainProgram = "apple-pi";
          };
        in {
          inherit apple-pi;
          default = apple-pi;
        });
    };
}
