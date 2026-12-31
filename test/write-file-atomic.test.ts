// Every file the standard writes goes through writeFileAtomic: the file at the target path is always either the
// old contents or the new, never a partial write, and two runs writing the same file at once each leave a whole one.
import { spawn } from "node:child_process"
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { writeFileAtomic, writeFileAtomicAsync } from "../scripts/write-file-atomic.mjs"

/** The mode a file had when its final mode was set. */
const MODES_BEFORE: number[] = []
vi.mock("node:fs", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs")>()
  const chmodSpy: typeof original.chmodSync = (file, mode) => {
    MODES_BEFORE.push(original.statSync(file).mode & 0o777)
    original.chmodSync(file, mode)
  }
  return { ...original, chmodSync: chmodSpy }
})
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>()
  const chmodSpy: typeof original.chmod = async (file, mode) => {
    MODES_BEFORE.push((await original.stat(file)).mode & 0o777)
    await original.chmod(file, mode)
  }
  return { ...original, chmod: chmodSpy }
})

let dir: string
beforeEach(() => {
  MODES_BEFORE.length = 0
  dir = mkdtempSync(path.join(tmpdir(), "ipc-atomic-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe.each([
  [
    "writeFileAtomic",
    (file: string, data: string, options?: { mode?: number }) =>
      writeFileAtomic(file, data, options),
  ],
  [
    "writeFileAtomicAsync",
    (file: string, data: string, options?: { mode?: number }) =>
      writeFileAtomicAsync(file, data, options),
  ],
] as const)("%s", (_name, write) => {
  it("writes a new file and leaves no temporary file beside it", async () => {
    const file = path.join(dir, "a.json")
    await write(file, "new\n")
    expect(readFileSync(file, "utf8")).toBe("new\n")
    expect(readdirSync(dir)).toEqual(["a.json"])
  })

  it("replaces an existing file", async () => {
    const file = path.join(dir, "hook")
    writeFileSync(file, "old")
    await write(file, "new")
    expect(readFileSync(file, "utf8")).toBe("new")
  })

  // Windows keeps no POSIX permission bits, so the two mode tests run on POSIX only (a frozen platform row each).
  it.skipIf(process.platform === "win32")("keeps an existing file's mode", async () => {
    const file = path.join(dir, "hook")
    writeFileSync(file, "old")
    // Group write is a bit the usual umask takes away from a new file.
    for (const mode of [0o755, 0o775, 0o640]) {
      chmodSync(file, mode)
      await write(file, "new")
      expect(statSync(file).mode & 0o777).toBe(mode)
    }
  })

  it.skipIf(process.platform === "win32")("sets the mode it is given", async () => {
    const file = path.join(dir, "secret")
    await write(file, "x", { mode: 0o600 })
    expect(statSync(file).mode & 0o777).toBe(0o600)
    // It was never open to others, not even while it was written.
    expect(MODES_BEFORE).toEqual([0o600])
  })

  it("raises the write's own error when no temporary file could be made", async () => {
    const file = path.join(dir, "missing", "a.json")
    await expect(Promise.resolve().then(() => write(file, "x"))).rejects.toMatchObject({
      code: "ENOENT",
      syscall: "open",
    })
  })

  it("leaves the old file and no temporary file when the rename fails", async () => {
    const target = path.join(dir, "folder")
    writeFileSync(path.join(dir, "keep"), "old")
    // A directory at the target path makes the rename fail after the temporary file was written.
    const { mkdirSync } = await import("node:fs")
    mkdirSync(path.join(target, "inside"), { recursive: true })
    await expect(Promise.resolve().then(() => write(target, "new"))).rejects.toThrow()
    expect(readdirSync(dir).sort()).toEqual(["folder", "keep"])
  })
})

it("two processes writing one file at once each leave it whole", async () => {
  const file = path.join(dir, "shared.json")
  const helper = path.resolve(import.meta.dirname, "..", "scripts", "write-file-atomic.mjs")
  const getWriter = (letter: string) =>
    new Promise<number | null>((resolve) => {
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { writeFileAtomic } = await import(${JSON.stringify(pathToFileURL(helper).href)}); for (let i = 0; i < 20; i++) writeFileAtomic(${JSON.stringify(file)}, "${letter}".repeat(200_000))`,
        ],
        { stdio: "inherit" },
      )
      child.on("exit", resolve)
    })
  expect(await Promise.all([getWriter("a"), getWriter("b")])).toEqual([0, 0])
  const text = readFileSync(file, "utf8")
  expect([`${"a".repeat(200_000)}`, `${"b".repeat(200_000)}`]).toContain(text)
  expect(readdirSync(dir)).toEqual(["shared.json"])
})

// The class guard: a shipped file that writes a file directly could leave it half-written for the next run or a
// reader. Each write that may stay direct is named here with the reason it is safe.
const DIRECT_WRITES: Record<string, string> = {
  "scripts/write-file-atomic.mjs": "the helper itself writes the temporary file it renames",
  "scripts/stryker-vitest5-compat.mjs":
    "writes through its own temporary file and rename, with injectable file operations",
  "scripts/api-contract/baseline-store.ts": "writes a temporary file it renames into place",
  "scripts/api-contract/check.ts": "writes a temporary file it renames into place",
  "checks/suppressions.ts": "writes a scratch file it renames into place",
  "scripts/managed-files/sync.mjs":
    "the two diff inputs go into a fresh mkdtemp folder only this process reads",
  "scripts/run-lock.mjs":
    "creates the lock file with the exclusive `wx` flag, which must be one step so two runs cannot both take it",
  "scripts/contract-run.mjs":
    "appends to GITHUB_STEP_SUMMARY, the file GitHub gives each step to append to",
  "scripts/node-floor/run.mjs":
    "appends to the --output file, GITHUB_OUTPUT in the job, the file GitHub gives each step to append to",
}

it("every other shipped write goes through writeFileAtomic", () => {
  const root = path.resolve(import.meta.dirname, "..")
  const direct: string[] = []
  const walk = (folder: string): void => {
    for (const entry of readdirSync(path.join(root, folder), { withFileTypes: true })) {
      const rel = `${folder}/${entry.name}`
      if (entry.isDirectory()) walk(rel)
      else if (/\.(?:mjs|ts)$/u.test(entry.name) && !/\.d\.m?ts$/u.test(entry.name)) {
        const code = readFileSync(path.join(root, rel), "utf8").replaceAll(/^\s*\*.*$/gmu, "")
        if (/\b(?:writeFileSync|appendFileSync|fs\.writeFile|writeFile)\(/u.test(code))
          direct.push(rel)
      }
    }
  }
  for (const folder of ["bin", "checks", "runtime", "scripts"]) walk(folder)
  expect(direct.sort()).toEqual(Object.keys(DIRECT_WRITES).sort())
})
