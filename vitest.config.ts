import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Only our tests. Without this, vitest also collects *.test.ts from .direnv/flake-inputs (the nixpkgs
    // source that nix-direnv keeps there) and the run fails.
    include: ['test/**/*.test.ts'],
  },
})
