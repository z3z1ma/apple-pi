# Apple Pi with Nix

The optional flake builds the `apple-pi` CLI and browser host from source for Linux (x86-64 and ARM64) and macOS (Apple silicon). On Intel Macs, use [Homebrew](releases.md#homebrew) instead; the pinned Nixpkgs no longer supports that platform. It includes Node, the web UI, the native terminal module and the Rust relay. You don't need a separate Node or Rust installation. It doesn't install the desktop app, a browser or provider credentials.

## Run from a checkout

Use Nix with `nix-command` and `flakes` enabled. From the repository root:

```sh
nix flake check --no-build
nix build
./result/bin/apple-pi --version
```

To start in another project without installing into your profile, pass the checkout's absolute path to `nix run` **from the project directory**:

```sh
cd /path/to/your/project
nix run /path/to/apple-pi
```

This starts or attaches to the usual host. Follow [Get started](../README.md#get-started) for setup. Nix isolates the build, not the running agents: they use your account, working directory and tools.

## Install a specific revision

Replace `REV` with a full Git commit containing it:

```sh
nix profile install 'github:z3z1ma/apple-pi/REV#apple-pi'
apple-pi --help
```

The commit pins Apple Pi itself. Its `flake.lock` pins Nixpkgs, and the build uses `package-lock.json` and `hub/Cargo.lock`. The first build may download a compiler toolchain and compile the relay.

## Maintain the package

Run `nix flake check --all-systems --no-build` to evaluate all targets, then `nix build` on each platform you want to test. The build checks the installed version, a sample view, the UI bundle and the terminal module. Evaluation alone doesn't test native code.

After changing `package-lock.json`, set `npmDepsHash` in `flake.nix` to `lib.fakeHash`, run `nix build`, replace the placeholder with the reported `got: sha256-…` value in quotes and rebuild. Use `nix flake update nixpkgs` to update the toolchain separately. Review and commit the corresponding lock changes together.
