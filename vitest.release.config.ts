// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Release tests: run against the packed tarball before it is published (IPC_RELEASE_TGZ names it). They install from
// the registry, so they stay out of the everyday suite. `npm run test:release` runs them.
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/release/**/*.release.ts"],
    watch: false,
    testTimeout: 900_000,
    hookTimeout: 900_000,
  },
})
