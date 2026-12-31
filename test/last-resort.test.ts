import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"
import { installLastResort, ISSUES_URL, getLastResortMessage } from "../scripts/last-resort.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")

describe("the executable's last-resort handler", () => {
  it("prints the stack and what to do next", () => {
    const error = new Error("boom")
    const text = getLastResortMessage(error)
    expect(
      text.startsWith(
        "The internal-package-contract command stopped on an error no command handled:\nError: boom\n",
      ),
    ).toBe(true)
    expect(
      text.endsWith(
        `Run the same command again. If it stops the same way, report it at ${ISSUES_URL} with the output above.\n`,
      ),
    ).toBe(true)
  })

  it("prints a thrown value that is no Error as text, and an Error with no stack by its name and message", () => {
    expect(getLastResortMessage("plain")).toContain("handled:\nplain\nRun")
    const bare = new TypeError("no stack")
    Object.defineProperty(bare, "stack", { value: undefined })
    expect(getLastResortMessage(bare)).toContain("handled:\nTypeError: no stack\nRun")
  })

  it("watches uncaught exceptions and unhandled rejections, and exits 1 once it has written", () => {
    const events: string[] = []
    const calls: string[] = []
    const handle = installLastResort(
      {
        on: (event) => events.push(event),
        exit: (code) => calls.push(`exit ${String(code)}`),
      },
      (text) => calls.push(text.split("\n")[0]!),
    )
    expect(events).toEqual(["uncaughtException", "unhandledRejection"])
    handle(new Error("late"))
    expect(calls).toEqual([
      "The internal-package-contract command stopped on an error no command handled:",
      "exit 1",
    ])
  })

  it("writes no secret value from the process's environment", () => {
    const calls: string[] = []
    const handle = installLastResort(
      { on: () => undefined, exit: () => undefined, env: { GITHUB_TOKEN: "ghs_0123456789abcdef" } },
      (text) => calls.push(text),
    )
    handle(new Error("push to https://x:ghs_0123456789abcdef@github.com failed"))
    expect(calls[0]).toContain("push to https://x:[redacted GITHUB_TOKEN]@github.com failed")
    expect(calls[0]).not.toContain("ghs_0123456789abcdef")
  })

  it("ends a real process with exit 1 even when a later step sets a passing code", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-last-resort-"))
    try {
      const script = path.join(dir, "run.mjs")
      const module = pathToFileURL(path.join(ROOT, "scripts", "last-resort.mjs")).href
      writeFileSync(
        script,
        `import { installLastResort } from ${JSON.stringify(module)}\ninstallLastResort(process)\nsetTimeout(() => { process.exitCode = 0 }, 50)\nPromise.reject(new Error("rejected"))\n`,
      )
      const result = spawnSync(process.execPath, [script], { encoding: "utf8" })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain("stopped on an error no command handled:\nError: rejected")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("is installed by the executable before any command runs", () => {
    const source = readFileSync(path.join(ROOT, "bin", "contract.mjs"), "utf8")
    expect(source.indexOf("installLastResort(process)")).toBeGreaterThan(0)
    expect(source.indexOf("installLastResort(process)")).toBeLessThan(
      source.indexOf("getUnknownCommand(process.argv"),
    )
  })
})
