import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getColorEnabled, getPainter } from "../scripts/contract-color.mjs"
import { runContract } from "../scripts/contract-run.mjs"

const TTY = { isTTY: true }
const PIPE = { isTTY: false }

describe("getColorEnabled()", () => {
  it("is on for a terminal and off for a pipe", () => {
    expect(getColorEnabled({}, TTY)).toBe(true)
    expect(getColorEnabled({}, PIPE)).toBe(false)
    expect(getColorEnabled({}, undefined)).toBe(false)
  })
  it("honours NO_COLOR, whatever else is set", () => {
    expect(getColorEnabled({ NO_COLOR: "1" }, TTY)).toBe(false)
    expect(getColorEnabled({ NO_COLOR: "1", FORCE_COLOR: "1" }, TTY)).toBe(false)
    expect(getColorEnabled({ NO_COLOR: "" }, TTY)).toBe(true)
  })
  it("honours FORCE_COLOR without a terminal, and FORCE_COLOR=0 or false", () => {
    expect(getColorEnabled({ FORCE_COLOR: "1" }, PIPE)).toBe(true)
    expect(getColorEnabled({ FORCE_COLOR: "true" }, PIPE)).toBe(true)
    expect(getColorEnabled({ FORCE_COLOR: "0" }, TTY)).toBe(false)
    expect(getColorEnabled({ FORCE_COLOR: "false" }, TTY)).toBe(false)
    expect(getColorEnabled({ FORCE_COLOR: "" }, TTY)).toBe(true)
    expect(getColorEnabled({ FORCE_COLOR: "" }, PIPE)).toBe(false)
  })
})

describe("getPainter()", () => {
  it("returns the text unchanged when colour is off", () => {
    expect(getPainter({}, PIPE)("fail", "FAIL")).toBe("FAIL")
  })
  it("wraps the text in an escape code when colour is on, keeping the words", () => {
    expect(getPainter({ FORCE_COLOR: "1" }, PIPE)("fail", "FAIL")).toBe("\u001B[31mFAIL\u001B[0m")
    expect(getPainter({ FORCE_COLOR: "1" }, PIPE)("pass", "PASS")).toBe("\u001B[32mPASS\u001B[0m")
    expect(getPainter({ FORCE_COLOR: "1" }, PIPE)("skipped", "SKIPPED")).toBe(
      "\u001B[33mSKIPPED\u001B[0m",
    )
  })
})

describe("the contract's output", () => {
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-color-"))
    process.exitCode = undefined
  })
  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    process.exitCode = undefined
  })

  const fake = vi.fn(
    (config: { checks: Record<string, unknown> }, options?: { checks: readonly string[] }) => {
      // With no list asked for, the engine runs every check the config names.
      const ids = options?.checks ?? Object.keys(config.checks)
      return Promise.resolve({
        evidence: {
          version: 1,
          startedAt: "2026-01-01T00:00:00.000Z",
          completedAt: "2026-01-01T00:00:01.000Z",
          durationMs: 1000,
          // A whole record per check, as the engine writes one: the log for a failing check reads every field.
          checks: Object.fromEntries(
            ids.map((id) => [
              id,
              {
                command: "tool",
                args: [],
                status: "completed",
                exitCode: id === "Lint" ? 1 : 0,
                signal: null,
                startedAt: "2026-01-01T00:00:00.000Z",
                durationMs: 1,
                stdout: "",
                stderr: "",
              },
            ]),
          ),
        },
        verdict: {
          passed: false,
          checks: Object.fromEntries(
            ids.map((id) => [id, { outcome: id === "Lint" ? "fail" : "pass", rationale: "r" }]),
          ),
        },
      })
    },
  )

  const getOutput = async (env: NodeJS.ProcessEnv, isTTY: boolean) => {
    let text = ""
    await runContract({
      runRepoContract: fake as never,
      config: { checks: { Lint: {}, Tests: {} } },
      cwd,
      title: "T",
      argv: [],
      env,
      out: { write: (chunk: string) => (text += chunk), isTTY },
    })
    return text
  }

  it("carries every result as words, with no escape code, when NO_COLOR is set", async () => {
    const text = await getOutput({ NO_COLOR: "1", FORCE_COLOR: "1" }, true)
    expect(text).not.toContain("\u001B")
    expect(text).toContain("[FAIL] Lint: r")
    expect(text).toContain("[PASS] Tests: r")
    expect(text).toContain("\nFAIL\n")
  })

  it("carries every result as words when output is not a terminal", async () => {
    expect(await getOutput({}, false)).not.toContain("\u001B")
  })

  it("paints the labels, and still prints them, when FORCE_COLOR is set", async () => {
    const text = await getOutput({ FORCE_COLOR: "1" }, false)
    expect(text).toContain("[\u001B[31mFAIL\u001B[0m] Lint: r")
    expect(text).toContain("[\u001B[32mPASS\u001B[0m] Tests: r")
    expect(text).toContain("\n\u001B[31mFAIL\u001B[0m\n")
    // Stripped of colour, the output is the same words a reader without colour sees.
    // eslint-disable-next-line no-control-regex -- the test strips the escape codes it asked for
    expect(text.replace(/\u001B\[\d+m/g, "")).toBe(await getOutput({ NO_COLOR: "1" }, false))
  })
})
