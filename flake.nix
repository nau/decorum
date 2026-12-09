{
  # nixpkgs and flake-utils are pinned in flake.lock to the same revisions as
  # ~/projects/lantr/vela, so both projects share one set of store paths.
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, flake-utils, nixpkgs, ... }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs { inherit system; };
      in
      {
        # The Subsurface dive planner as a command-line oracle: `scripts/oracle/subsurface/run.sh`.
        # Linux only (nixpkgs Subsurface needs bluez); on a Mac the script runs the build in Docker.
        # The driver is compiled as one more test of the Subsurface tree, next to tests/testplan.cpp.
        packages = pkgs.lib.optionalAttrs pkgs.stdenv.isLinux {
          subsurface-oracle = pkgs.subsurface.overrideAttrs (old: {
            pname = "subsurface-oracle";
            postPatch = (old.postPatch or "") + ''
              cp ${./scripts/oracle/subsurface/oracle.cpp} tests/oracle.cpp
              cp ${./scripts/oracle/subsurface/oracle.h} tests/oracle.h
              echo 'TEST(Oracle oracle.cpp)' >> tests/CMakeLists.txt
            '';
            cmakeFlags = old.cmakeFlags ++ [ "-DBUILD_TESTS=ON" ];
            buildFlags = [ "Oracle" ];
            dontWrapQtApps = true;
            installPhase = ''
              mkdir -p $out/bin
              cp tests/Oracle $out/bin/subsurface-oracle
            '';
          });
        };

        # `nix develop` and direnv (`use flake` in .envrc).
        devShells.default = pkgs.mkShellNoCC { # no C compiler: esbuild, tsc and vitest need none
          # Fixes bash prompt/autocomplete issues with subshells (e.g. in VS Code) under nix develop/direnv
          buildInputs = [ pkgs.bashInteractive ];
          packages = with pkgs; [
            git
            nodejs_24 # the same Node as vela, so the store holds one
          ];
        };
      });
}
