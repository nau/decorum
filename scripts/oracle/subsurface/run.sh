#!/usr/bin/env bash
# Build the Subsurface oracle with nix in a Linux container and run it on a list of dives.
# Usage: scripts/oracle/subsurface/run.sh <cases.txt> <out.txt>     (paths inside the repository)
# The nix store stays in the Docker volume `decorum-nix`, so the second build takes seconds.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../../.." && pwd)
in=$1
out=$2
docker run --rm -v "$repo":/src -v decorum-nix:/nix -e ORACLE_IN="/src/$in" -e ORACLE_OUT="/src/$out" \
  -e QT_QPA_PLATFORM=offscreen nixos/nix:latest sh -c '
    set -e
    git config --global --add safe.directory /src
    nix --extra-experimental-features "nix-command flakes" build --cores ${ORACLE_CORES:-6} --max-jobs 2 \
      -o /tmp/oracle "git+file:///src#subsurface-oracle"
    /tmp/oracle/bin/subsurface-oracle
  '
