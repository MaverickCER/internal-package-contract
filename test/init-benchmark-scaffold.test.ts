// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getUnmeasuredSuites } from "../scripts/benchmark/coverage/scan.mjs"
import {
  getDefaultOutput,
  LOCAL_DIRECTORY,
  ROOT_SUITE,
} from "../scripts/benchmark/results-location.mjs"

// `init` scaffolds a package's one suite at benchmarks/suite.mjs, the root of benchmarks/. The benchmark checks must
// read it, and a local run must write inside the package, where its .gitignore keeps the results out of git. This
// lives apart from init.test.ts, whose pin-sync cases need the standard's own git checkout.
const INIT_SCRIPT = path.resolve(import.meta.dirname, "../bin/scaffold.mjs")
let cwd: string

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-init-benchmark-"))
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

describe("the benchmark suite init scaffolds", { timeout: 120_000 }, () => {
  it("is given to the benchmark checks, and a local run of it stays inside the package and out of git", () => {
    spawnSync(process.execPath, [INIT_SCRIPT, "--name", "demo"], { cwd, encoding: "utf8" })
    expect(existsSync(path.join(cwd, "benchmarks", "suite.mjs"))).toBe(true)
    expect(getUnmeasuredSuites(cwd)).toEqual([ROOT_SUITE])
    expect(getDefaultOutput(path.join(cwd, "benchmarks"), {})).toBe(path.join(cwd, LOCAL_DIRECTORY))
    const git = ["-c", `core.excludesFile=${path.join(cwd, "no-global-ignore")}`]
    spawnSync("git", [...git, "init", "-q"], { cwd })
    const ignored = spawnSync(
      "git",
      [...git, "check-ignore", "-q", `${LOCAL_DIRECTORY}/results.json`],
      {
        cwd,
      },
    )
    expect(ignored.status).toBe(0)
  })
})
