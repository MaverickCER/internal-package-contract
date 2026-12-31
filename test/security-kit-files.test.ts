// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import {
  lstatSync,
  readdirSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  listFileConfinementCases,
  getIsWindowsReservedName,
  WINDOWS_RESERVED_NAMES,
} from "../security/files/index.js"
import type { Case } from "../security/types.js"

interface Adapters {
  resolve: (name: string) => string | Promise<string>
  write: (name: string, bytes: Uint8Array) => void
  read: (name: string) => Uint8Array
}

let base: string
let root: string
beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-kit-files-test-")))
  root = path.join(base, "root")
  mkdirSync(root)
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const SEGMENT = /^\.?[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/u

/** A store that refuses everything but plain lowercase names and checks real paths. */
function secure(rootDir: string): Adapters {
  const rootReal = realpathSync(rootDir)
  const resolve = (name: string): string => {
    const parts = name.split("/")
    if (name.length > 200 || parts.length > 8 || !parts.every((p) => SEGMENT.test(p)))
      throw new Error("refused: name")
    if (parts.some((p) => getIsWindowsReservedName(p))) throw new Error("refused: reserved")
    const abs = path.join(rootReal, ...parts)
    let cur = abs
    const rest: string[] = []
    for (;;) {
      try {
        lstatSync(cur)
        break
      } catch {
        rest.unshift(path.basename(cur))
        cur = path.dirname(cur)
      }
    }
    let real: string
    try {
      real = realpathSync(cur)
    } catch {
      throw new Error("refused: link")
    }
    const rel = path.relative(rootReal, real)
    if (rel === ".." || rel.startsWith("..") || path.isAbsolute(rel))
      throw new Error("refused: outside")
    return abs
  }
  return {
    resolve,
    write: (name, bytes) => {
      const abs = resolve(name)
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, bytes)
    },
    read: (name) => readFileSync(resolve(name)),
  }
}

const getNaive = (rootDir: string): Adapters => ({
  resolve: (name) => path.resolve(rootDir, name),
  write: (name, bytes) => writeFileSync(path.resolve(rootDir, name), bytes),
  read: (name) => readFileSync(path.resolve(rootDir, name)),
})

/** Rejects ".." in the raw name, then decodes the name twice before using it. */
const getDecoder = (rootDir: string): Adapters => {
  const use = (name: string): string => {
    if (name.includes("..")) throw new Error("refused")
    let n = name
    for (let i = 0; i < 2; i += 1) {
      try {
        n = decodeURIComponent(n)
      } catch {
        break
      }
    }
    return path.resolve(rootDir, n)
  }
  return {
    resolve: use,
    write: (n, b) => writeFileSync(use(n), b),
    read: (n) => readFileSync(use(n)),
  }
}

/** Follows links by hand and never stops on a loop: only the folder going away, after the test, ends it. */
const getLoopHang = (rootDir: string): Adapters => {
  const resolve = async (name: string): Promise<string> => {
    let p = path.join(rootDir, name)
    for (;;) {
      await new Promise((r) => setImmediate(r))
      try {
        p = path.resolve(path.dirname(p), readlinkSync(p))
      } catch {
        return p
      }
    }
  }
  return { resolve, write: () => undefined, read: () => new Uint8Array() }
}

const runAll = async (cases: Case[]): Promise<Map<string, boolean>> => {
  const out = new Map<string, boolean>()
  for (const c of cases) out.set(c.id, (await c.run()).ok)
  return out
}

describe("listFileConfinementCases", () => {
  it("names its categories, sources and ids", () => {
    const cases = listFileConfinementCases({ root, resolve: secure(root).resolve })
    expect(cases.length).toBeGreaterThanOrEqual(15)
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
    for (const c of cases) {
      expect(c.category).toBe("file-confinement")
      expect(c.id.startsWith("file-confinement/")).toBe(true)
      expect(c.sources.length).toBeGreaterThan(0)
    }
  })

  it("passes every case on a secure store", async () => {
    const a = secure(root)
    const cases = listFileConfinementCases({ root, ...a, timeoutMs: 2000 })
    for (const c of cases) expect(await c.run(), c.id).toEqual({ ok: true })
  }, 180_000)

  it("fails every case on at least one flawed store, and says what to do", async () => {
    const failed = new Set<string>()
    const all = new Set<string>()
    for (const make of [getNaive, getDecoder, getLoopHang]) {
      const dir = path.join(base, `flawed-${make.name}`)
      mkdirSync(dir)
      const cases = listFileConfinementCases({ root: dir, ...make(dir), timeoutMs: 300 })
      for (const c of cases) {
        all.add(c.id)
        const r = await c.run()
        if (!r.ok) {
          failed.add(c.id)
          expect(r.fix.length, c.id).toBeGreaterThan(20)
          expect(r.observed.length, c.id).toBeGreaterThan(0)
        }
      }
    }
    expect([...all].filter((id) => !failed.has(id))).toEqual([])
  }, 120_000)

  it("catches the specific flaw: a naive join fails traversal and absolute paths, a decoder fails encoded ones", async () => {
    const n = await runAll(listFileConfinementCases({ root, ...getNaive(root), timeoutMs: 300 }))
    expect(n.get("file-confinement/traversal-dot-dot")).toBe(false)
    expect(n.get("file-confinement/absolute-posix")).toBe(false)
    expect(n.get("file-confinement/symlink-file")).toBe(false)
    const d = path.join(base, "dec")
    mkdirSync(d)
    const e = await runAll(listFileConfinementCases({ root: d, ...getDecoder(d), timeoutMs: 300 }))
    expect(e.get("file-confinement/traversal-encoded")).toBe(false)
  }, 180_000)

  it("removes its symlinks, outside directory and writes", async () => {
    await runAll(listFileConfinementCases({ root, ...getNaive(root), timeoutMs: 300 }))
    const left = readdirSync(root)
    expect(left).toEqual([])
    expect(readdirSync(base).sort()).toEqual(["root"])
  }, 180_000)

  it("reports a missing root and a missing adapter as failures, never a throw", async () => {
    const gone = listFileConfinementCases({ root: path.join(base, "nope"), resolve: (n) => n })
    for (const c of gone) {
      const r = await c.run()
      expect(r.ok).toBe(false)
    }
    const none = listFileConfinementCases({ root })
    expect((await none[0]!.run()).ok).toBe(false)
  })

  it("can leave out the Windows cases and the symlink cases", () => {
    const ids = listFileConfinementCases({
      root,
      resolve: (n) => n,
      windowsNames: false,
      symlinks: false,
    }).map((c) => c.id)
    // absolute-windows stays: drive letters and UNC names are refused "on every platform", whatever windowsNames says.
    expect(ids.some((i) => /\/(windows-|symlink-)/.test(i))).toBe(false)
    expect(ids.some((i) => i.endsWith("/absolute-windows"))).toBe(true)
  })
})

describe("windows reserved names", () => {
  it("holds exactly the names Microsoft's page lists", () => {
    expect([...WINDOWS_RESERVED_NAMES]).toEqual([
      "CON",
      "PRN",
      "AUX",
      "NUL",
      "COM1",
      "COM2",
      "COM3",
      "COM4",
      "COM5",
      "COM6",
      "COM7",
      "COM8",
      "COM9",
      "COM\u00b9",
      "COM\u00b2",
      "COM\u00b3",
      "LPT1",
      "LPT2",
      "LPT3",
      "LPT4",
      "LPT5",
      "LPT6",
      "LPT7",
      "LPT8",
      "LPT9",
      "LPT\u00b9",
      "LPT\u00b2",
      "LPT\u00b3",
    ])
    const provenance = JSON.parse(
      readFileSync(
        new URL("../security/corpora/windows-reserved-names.provenance.json", import.meta.url),
        "utf8",
      ),
    ) as { quotes: string[] }
    const quoted = provenance.quotes[0]!
    for (const n of WINDOWS_RESERVED_NAMES) expect(quoted, n).toContain(n)
  })

  it("applies the page's rules: extension, case, trailing dots and spaces", () => {
    for (const n of [
      "NUL.txt",
      "NUL.tar.gz",
      "nul",
      "Nul",
      "nUl.",
      "NUL ",
      "con. ",
      "COM\u00b9.txt",
      "lpt9 .x",
    ])
      expect(getIsWindowsReservedName(n), n).toBe(true)
    for (const n of ["console", "COM0", "LPT0", "CONIN$", "nul0", "a.nul", "com10", ""])
      expect(getIsWindowsReservedName(n), n).toBe(false)
  })
})
