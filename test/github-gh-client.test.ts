// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QUERY_LIMIT_MS } from "../scripts/command-limits.mjs"
import { createGhClient } from "../scripts/github/ruleset.mjs"

// The real cross-spawn, watched, so a test can read the options each `gh` call was started with.
const SPAWNED = vi.hoisted(() => ({ options: [] as unknown[] }))
vi.mock("cross-spawn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("cross-spawn")>()
  return {
    ...actual,
    sync: (command: string, args: string[], options: Record<string, unknown>) => {
      SPAWNED.options.push(options)
      return actual.sync(command, args, options)
    },
  }
})

/**
 * Writes a stand-in `gh` at `fake` that runs `body` with Node.js: a batch file that runs a script on Windows, an
 * executable script with a shebang elsewhere. Setup only: every assertion runs on every platform.
 */
function writeStandIn(fake: string, body: string): void {
  if (process.platform === "win32") {
    writeFileSync(`${fake}.js`, body)
    writeFileSync(`${fake}.cmd`, `@"${process.execPath}" "${fake}.js" %*\r\n`)
  } else {
    writeFileSync(fake, `#!${process.execPath}\n${body}`)
    chmodSync(fake, 0o755)
  }
}

describe("createGhClient: every gh call init --github and report --comment make has a time limit", () => {
  let bin: string
  let before: string | undefined

  beforeEach(() => {
    SPAWNED.options.length = 0
    bin = mkdtempSync(path.join(tmpdir(), "ipc-gh-client-"))
    before = process.env["PATH"]
    process.env["PATH"] = `${bin}${path.delimiter}${before ?? ""}`
  })

  afterEach(() => {
    process.env["PATH"] = before
    // Windows keeps the folder while a stopped stand-in still runs there.
    rmSync(bin, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
  })

  it("starts each call with the commands' query limit unless told otherwise", () => {
    writeStandIn(path.join(bin, "gh"), 'process.stdout.write("gh version 2")\n')
    const result = createGhClient(bin).gh(["--version"])
    expect(result.status).toBe(0)
    expect(SPAWNED.options).toHaveLength(1)
    expect(SPAWNED.options[0]).toMatchObject({ cwd: bin, timeout: QUERY_LIMIT_MS })
  })

  it("hands gh what it is given to read, as the body of a request", () => {
    writeStandIn(
      path.join(bin, "gh"),
      'process.stdin.on("data", (text) => process.stdout.write(`read ${text}`))\n',
    )
    expect(createGhClient(bin).gh(["api", "--input", "-"], '{"a":1}').stdout).toBe('read {"a":1}')
  })

  it("stops a call that outlasts its limit, and says so and what to do next", () => {
    writeStandIn(
      path.join(bin, "gh"),
      'setTimeout(() => { process.stdout.write("late"); process.exit(0) }, 3000)\n',
    )
    const started = Date.now()
    const result = createGhClient(bin, 300).gh(["api", "repos/o/r/rulesets"])
    expect(result).toEqual({
      status: null,
      stdout: "",
      stderr:
        "`gh api repos/o/r/rulesets` was stopped after 0.3 s without an answer. Check that GitHub is reachable, then run the command again",
    })
    expect(Date.now() - started).toBeLessThan(2500)
  })
})
