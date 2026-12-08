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
