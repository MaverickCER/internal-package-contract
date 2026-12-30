// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The verified actionlint runner is a public entry point, `@maverickcer/internal-package-contract/actionlint`, for a
// package that lints workflows the GithubActions check does not read (rc lints the examples its docs tell consumers to
// copy). Through the package name: the module runs nothing on import, its main() hands actionlint the arguments
// unchanged and returns its exit code, and the file run as a script does the same.
import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CACHE, runActionlint } from "@maverickcer/internal-package-contract/actionlint"

const REQUIRE = createRequire(import.meta.url)
let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(realpathSync(tmpdir()), "ipc-actionlint-export-"))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe("@maverickcer/internal-package-contract/actionlint", () => {
  it("resolves to the run script, and its cache defaults under the consumer's node_modules", () => {
    expect(REQUIRE.resolve("@maverickcer/internal-package-contract/actionlint")).toBe(
      path.resolve(import.meta.dirname, "..", "scripts", "actionlint", "run.mjs"),
    )
    expect(DEFAULT_CACHE).toBe(
      path.join("node_modules", ".cache", "internal-package-contract", "actionlint"),
    )
  })

  it("passes the arguments to actionlint unchanged and returns its exit code", async () => {
    const spawn = vi.fn<(binary: string, args: string[], options: object) => { status: number }>(
      () => ({
        status: 7,
      }),
    )
    const code = await runActionlint(
      { ACTIONLINT_BIN: "/opt/actionlint" },
      ["-shellcheck=", "-version"],
      {
        spawn: spawn as never,
        cwd: dir,
      },
    )
    expect(code).toBe(7)
    expect(spawn.mock.calls[0]?.slice(0, 2)).toEqual([
      "/opt/actionlint",
      ["-shellcheck=", "-version"],
    ])
  })

  it.skipIf(process.platform === "win32")(
    "runs as a script: `-version` reaches actionlint, and its code comes back",
    () => {
      const actionlint = path.join(dir, "actionlint")
      writeFileSync(actionlint, '#!/bin/sh\nprintf "%s\\n" "$*"\nexit 0\n')
      chmodSync(actionlint, 0o755)
      const run = spawnSync(
        process.execPath,
        [
          REQUIRE.resolve("@maverickcer/internal-package-contract/actionlint"),
          "-shellcheck=",
          "-version",
        ],
        { cwd: dir, env: { ACTIONLINT_BIN: actionlint, PATH: "/usr/bin:/bin" }, encoding: "utf8" },
      )
      expect({ status: run.status, stdout: run.stdout }).toEqual({
        status: 0,
        stdout: "-shellcheck= -version\n",
      })
    },
  )
})
