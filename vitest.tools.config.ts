// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Tool tests: they run an outside tool the everyday suite does not assume, and fail with a named error when it is
// missing. Today that is shellcheck, through the pinned actionlint, over every workflow a consumer gets from this
// package. CI runs them on ubuntu-latest, whose image carries shellcheck. `npm run test:tools` runs them.
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/tools/**/*.tools.ts"],
    watch: false,
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
})
