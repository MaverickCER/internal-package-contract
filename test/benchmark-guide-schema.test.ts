// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { RESULTS_SCHEMA_VERSION } from "../scripts/benchmark/kit/index.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

describe("the benchmark guides", () => {
  it.each(["benchmarks/README.md", "template/benchmarks/README.md"])(
    "%s names the results schema version the kit writes and checks",
    (file) => {
      const text = readFileSync(path.join(ROOT, file), "utf8")
      const stated = [...text.matchAll(/`schemaVersion` (\d+)/gu)].map((match) => Number(match[1]))
      expect(stated.length).toBeGreaterThan(0)
      expect(stated).toEqual(stated.map(() => RESULTS_SCHEMA_VERSION))
    },
  )
})
