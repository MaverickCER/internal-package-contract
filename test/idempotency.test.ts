import { spawnSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { COPIES } from "../scripts/managed-files/inspect.mjs"
import { run as sync } from "../scripts/managed-files/sync.mjs"
import { getRepinWorkflows } from "../scripts/repin-workflows.mjs"
import { run as upgrade } from "../scripts/upgrade/run.mjs"

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..")
const VERSION = (
  JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as { version: string }
).version
const SHA = "a".repeat(40)
const NAME = "@maverickcer/internal-package-contract"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-idempotent-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const getConsumer = (): void => {
  write(
    "package.json",
    `${JSON.stringify({ name: "demo", version: "1.0.0", devDependencies: { [NAME]: `github:MaverickCER/internal-package-contract#v${VERSION}` } }, null, 2)}\n`,
  )
  write(
    "package-lock.json",
    JSON.stringify({
      packages: {
        [`node_modules/${NAME}`]: {
          resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
        },
      },
    }),
  )
}
/** Every file under `dir` (except .git) with its bytes and modification time. */
const getSnapshot = (): Record<string, { text: string; mtimeMs: number }> => {
  const found: Record<string, { text: string; mtimeMs: number }> = {}
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name)
      if (entry.name === ".git") continue
      if (entry.isDirectory()) walk(full)
      else
        found[path.relative(dir, full)] = {
          text: readFileSync(full, "utf8"),
          mtimeMs: statSync(full).mtimeMs,
        }
    }
  }
  walk(dir)
  return found
}
const getIo = () => {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
  }
}

describe("sync is idempotent", () => {
  it("writes every managed file once, then changes nothing: not the bytes, not the modification times", () => {
    getConsumer()
    const first = getIo()
    expect(
      sync({
        argv: ["--apply", "--update"],
        cwd: dir,
        packageRoot: PACKAGE_ROOT,
        io: first.io,
        copies: COPIES,
        findTagCommit: () => SHA,
      }),
    ).toBe(0)
    expect(first.out.join("")).toMatch(/^written {2}/m)
    const before = getSnapshot()
    expect(Object.keys(before).length).toBeGreaterThan(2)
    const second = getIo()
    expect(
      sync({
        argv: ["--apply", "--update"],
        cwd: dir,
        packageRoot: PACKAGE_ROOT,
        io: second.io,
        copies: COPIES,
        findTagCommit: () => SHA,
      }),
    ).toBe(0)
    expect(second.out.join("")).not.toMatch(/written|updated|drifted|missing/)
    expect(second.out.join("")).toMatch(/^current {2}/m)
    expect(getSnapshot()).toEqual(before)
  })
  it("reports a clean tree the same way without --apply", () => {
    getConsumer()
    sync({
      argv: ["--apply"],
      cwd: dir,
      packageRoot: PACKAGE_ROOT,
      io: getIo().io,
      copies: COPIES,
      findTagCommit: () => SHA,
    })
    const after = getIo()
    expect(
      sync({
        argv: [],
        cwd: dir,
        packageRoot: PACKAGE_ROOT,
        io: after.io,
        copies: COPIES,
        findTagCommit: () => SHA,
      }),
    ).toBe(0)
    expect(after.out.join("")).not.toMatch(/missing|drifted/)
  })
  it("enrolling a managed copy twice writes the same package.json and the same copy", () => {
    getConsumer()
    const name = COPIES[0]?.name ?? ""
    expect(
      sync({
        argv: ["--add", name],
        cwd: dir,
        packageRoot: PACKAGE_ROOT,
        io: getIo().io,
        copies: COPIES,
        findTagCommit: () => SHA,
      }),
    ).toBe(0)
    const before = getSnapshot()
    const again = getIo()
    expect(
      sync({
        argv: ["--add", name],
        cwd: dir,
        packageRoot: PACKAGE_ROOT,
        io: again.io,
        copies: COPIES,
        findTagCommit: () => SHA,
      }),
    ).toBe(0)
    const after = getSnapshot()
    expect(Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v.text]))).toEqual(
      Object.fromEntries(Object.entries(before).map(([k, v]) => [k, v.text])),
    )
  })
})

describe("upgrade is idempotent", () => {
  const getGit = (...args: string[]) =>
    spawnSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.test",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: dir, encoding: "utf8" },
    )
  /** Runs the steps upgrade names: the install is a no-op, the re-pin and the managed files are the real ones. */
  const getHooks = () => ({
    findTagCommit: () => SHA,
    spawn: (command: string, args: string[]) => {
      if (command === "node" && args[0]?.endsWith("repin-workflows.mjs")) {
        getRepinWorkflows(dir, args[1] ?? "", args[2] ?? "", args[3] ?? "")
      } else if (command === "node" && args.includes("sync")) {
        sync({
          argv: ["--apply", "--update"],
          cwd: dir,
          packageRoot: PACKAGE_ROOT,
          io: getIo().io,
          copies: COPIES,
          findTagCommit: () => SHA,
        })
      }
      return 0
    },
  })

  it("moves the package once, and a second run to the same release changes nothing", () => {
    getConsumer()
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
    getGit("init", "-q")
    getGit("add", "-A")
    getGit("commit", "-q", "-m", "start")
    const tag = `v${VERSION}`
    expect(upgrade({ argv: [tag], cwd: dir, io: getIo().io, hooks: getHooks() })).toBe(0)
    getGit("add", "-A")
    expect(getGit("status", "--porcelain").stdout).not.toBe("")
    getGit("commit", "-q", "-m", "upgrade")
    const before = getSnapshot()
    const second = getIo()
    expect(upgrade({ argv: [tag], cwd: dir, io: second.io, hooks: getHooks() })).toBe(0)
    expect(second.err.join("")).toBe("")
    expect(getGit("status", "--porcelain").stdout).toBe("")
    expect(getSnapshot()).toEqual(before)
  })
})
