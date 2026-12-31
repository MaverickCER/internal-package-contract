import { defineConfig } from "vitest/config"
import { ENTRY_SHELLS, NON_RUNTIME, SCOPE_FILES } from "./scope.mjs"

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "template/**"],
    watch: false,
    // git-isolation.setup.ts (the fleet's copy, from env-cap) gives every git process a global config with an empty
    // core.hooksPath, so no hook of the machine runs inside a test; it runs after the GIT_* variables are cleared.
    setupFiles: [
      "./test/setup-git-environment.ts",
      "./test/support/git-isolation.setup.ts",
      "./test/setup-git-write-guard.ts",
    ],
    // A test or hook that starts a process, reads the whole repository or runs the compiler takes as long as the
    // machine lets it, so both budgets leave room for a loaded runner: test/meta/slow-test-timeouts.test.ts keeps them,
    // and every timeout a test file writes, at 120 s or more.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Each test's line in the JSON report: ci/platform-skips.ts matches a skipped test to its listed site by it.
    includeTaskLocation: true,
    coverage: {
      provider: "v8",
      // Everything this package ships and runs: see scope.mjs for the one exclusion (process entry
      // points) and why.
      include: [
        "checks/**/*.ts",
        "runtime/**/*.ts",
        "scripts/**/*.{ts,mjs}",
        "bin/**/*.mjs",
        ...SCOPE_FILES,
      ],
      exclude: [...NON_RUNTIME, ...ENTRY_SHELLS],
      reporter: ["text", "html", "lcov", "json-summary"],
      thresholds: {
        branches: 80,
        functions: 80,
        lines: 80,
        statements: 80,
      },
    },
  },
})
