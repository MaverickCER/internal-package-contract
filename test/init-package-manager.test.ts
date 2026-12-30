import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { run } from "../scripts/init/existing.mjs"
import { run as setup } from "../scripts/init/run.mjs"
import {
  detectPackageManager,
  getLockfilesIn,
  getScriptFor,
  SUPPORTED,
} from "../scripts/init/package-manager.mjs"

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..")
const SHA = "d".repeat(40)
let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-manager-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}

describe("detectPackageManager()", () => {
  it("is npm without a lockfile", () => {
    expect(detectPackageManager(dir)).toEqual({ ok: true, manager: "npm", lockfile: undefined })
  })
  it("reads npm from package-lock.json", () => {
    write("package-lock.json", "{}")
    expect(detectPackageManager(dir)).toEqual({
      ok: true,
      manager: "npm",
      lockfile: "package-lock.json",
    })
  })
  it.each([
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lockb", "bun"],
    ["bun.lock", "bun"],
  ])("refuses %s (%s), naming the reason and the next step", (lockfile, manager) => {
    write(lockfile, "")
    const found = detectPackageManager(dir)
    expect(found.ok).toBe(false)
    const message = found.ok ? "" : found.message
    expect(message).toContain(`this package uses ${manager} (${lockfile})`)
    expect(message).toContain("are npm's")
    expect(message).toContain(
      `Switch the package to npm (remove ${lockfile}, run \`npm install\`), then run init again.`,
    )
  })
  it("refuses two managers' lockfiles and says which to remove", () => {
    write("package-lock.json", "{}")
    write("yarn.lock", "")
    const found = detectPackageManager(dir)
    expect(found.ok ? "" : found.message).toBe(
      "package-lock.json and yarn.lock both exist, so init cannot tell which package manager this package uses. Remove the lockfile of the manager you do not use, then run init again.",
    )
  })
  it("counts bun.lockb and bun.lock as one manager", () => {
    write("bun.lockb", "")
    write("bun.lock", "")
    expect(getLockfilesIn(dir)).toEqual([{ manager: "bun", lockfile: "bun.lockb" }])
  })
})

describe("getScriptFor()", () => {
  it("spells npm run for the manager", () => {
    expect(SUPPORTED["npm"]).toEqual({ run: "npm run" })
    expect(getScriptFor("npm", "npm run clean && tsup")).toBe("npm run clean && tsup")
  })
})

const getHarness = () => {
  const out: string[] = []
  const err: string[] = []
  const calls: string[][] = []
  return {
    out,
    err,
    calls,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
    hooks: {
      packageRoot: PACKAGE_ROOT,
      spawn: (command: string, args: string[]) => {
        calls.push([command, ...args])
        if (command === "npm") {
          write(
            "package-lock.json",
            JSON.stringify({
              packages: {
                "node_modules/internal-package-contract": { resolved: `git+ssh://x/y.git#${SHA}` },
              },
            }),
          )
        }
        return 0
      },
      capture: (_command: string, args: string[]) => {
        if (args[0] === "remote") return { status: 0, stdout: "git@github.com:Acme/widgets.git\n" }
        if (args[0] === "ls-remote") return { status: 0, stdout: "x\trefs/tags/v0.12.0\n" }
        return { status: 0, stdout: "" }
      },
    },
  }
}

describe("init with another package manager", () => {
  it.each(["pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock"])(
    "refuses a package with %s before it writes anything",
    (lockfile) => {
      write("package.json", JSON.stringify({ name: "@acme/widgets", version: "1.0.0" }))
      write(lockfile, "")
      const before = readFileSync(path.join(dir, "package.json"), "utf8")
      const h = getHarness()
      expect(run({ argv: [], cwd: dir, io: h.io, hooks: h.hooks })).toBe(1)
      expect(h.err.join("")).toMatch(/^\[init\] this package uses \w+ \(/)
      expect(h.err.join("")).toContain("Switch the package to npm")
      expect(h.calls).toEqual([])
      expect(readFileSync(path.join(dir, "package.json"), "utf8")).toBe(before)
      expect(h.out).toEqual([])
    },
  )

  it("refuses a dry run too, because the plan would be for scripts that do not run", () => {
    write("package.json", JSON.stringify({ name: "@acme/widgets", version: "1.0.0" }))
    write("pnpm-lock.yaml", "")
    const h = getHarness()
    expect(run({ argv: ["--dry-run", "--json"], cwd: dir, io: h.io, hooks: h.hooks })).toBe(1)
    expect(h.out).toEqual([])
  })

  it("refuses a new package in a directory that has another manager's lockfile", () => {
    write("pnpm-lock.yaml", "")
    const h = getHarness()
    expect(setup({ argv: ["--name", "new"], cwd: dir, io: h.io, hooks: h.hooks })).toBe(1)
    expect(h.err.join("")).toContain("this package uses pnpm (pnpm-lock.yaml)")
    expect(h.calls).toEqual([])
  })

  it("writes npm scripts for an npm package and says the manager in its next steps", () => {
    write(
      "package.json",
      JSON.stringify({ name: "@acme/widgets", version: "1.0.0", description: "w" }),
    )
    write("package-lock.json", "{}")
    const h = getHarness()
    expect(run({ argv: [], cwd: dir, io: h.io, hooks: h.hooks })).toBe(0)
    const scripts = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).scripts
    expect(scripts.verify).toBe(
      "npm run typecheck && npm run lint && npm run format:check && npm run build && npm run test:coverage",
    )
    expect(h.out.join("")).toContain("  1. npm run contract\n")
  })
})
