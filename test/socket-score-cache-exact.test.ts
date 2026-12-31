import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  cacheTtlMs,
  getIsTrustedDir,
  getIsPackageSpec,
  getIsValidEntry,
  readCached,
  writeCached,
} from "../scripts/socket-score-cache.mjs"

const POSIX_ONLY = it.skipIf(process.platform === "win32")
let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ipc-score-cache-exact-"))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

const score = (over: Record<string, unknown> = {}) => ({
  package: "left-pad",
  scoredVersion: "1.0.0",
  alerts: [{ name: "unmaintained" }],
  ...over,
})
const getEntry = (data: unknown, savedAt: unknown = 1) => ({ savedAt, data })

describe("cacheTtlMs()", () => {
  it("uses the hours given when they are above zero, and 24 otherwise", () => {
    const day = 24 * 3_600_000
    expect(cacheTtlMs({ IPC_SOCKET_CACHE_TTL_HOURS: "0" })).toBe(day)
    expect(cacheTtlMs({ IPC_SOCKET_CACHE_TTL_HOURS: "0.5" })).toBe(1_800_000)
    expect(cacheTtlMs({ IPC_SOCKET_CACHE_TTL_HOURS: "" })).toBe(day)
    expect(cacheTtlMs({ IPC_SOCKET_CACHE_TTL_HOURS: "Infinity" })).toBe(day)
    expect(cacheTtlMs({ IPC_SOCKET_CACHE_TTL_HOURS: "1" })).toBe(3_600_000)
  })
})

describe("getIsTrustedDir()", () => {
  it("trusts a directory only its owner can write", () => {
    const dir = path.join(root, "d")
    mkdirSync(dir, { mode: 0o700 })
    expect(getIsTrustedDir(dir)).toBe(true)
    chmodSync(dir, 0o755)
    expect(getIsTrustedDir(dir)).toBe(true)
  })

  POSIX_ONLY(
    "distrusts one that group or others can write, and one that is not a directory or does not exist",
    () => {
      const dir = path.join(root, "d")
      mkdirSync(dir)
      for (const mode of [0o775, 0o757, 0o777, 0o770, 0o707]) {
        chmodSync(dir, mode)
        expect(getIsTrustedDir(dir), mode.toString(8)).toBe(false)
      }
      const file = path.join(root, "f")
      writeFileSync(file, "x")
      expect(getIsTrustedDir(file)).toBe(false)
      expect(getIsTrustedDir(path.join(root, "missing"))).toBe(false)
    },
  )

  POSIX_ONLY("distrusts a directory owned by someone else", () => {
    const dir = path.join(root, "d")
    mkdirSync(dir, { mode: 0o700 })
    vi.spyOn(process, "getuid").mockReturnValue((process.getuid?.() ?? 0) + 1)
    expect(getIsTrustedDir(dir)).toBe(false)
  })

  POSIX_ONLY(
    "trusts any directory on a platform with no POSIX ownership, or when there is no uid to compare",
    () => {
      const dir = path.join(root, "d")
      mkdirSync(dir)
      chmodSync(dir, 0o777)
      expect(getIsTrustedDir(dir)).toBe(false)
      const platform = Object.getOwnPropertyDescriptor(process, "platform")
      Object.defineProperty(process, "platform", { value: "win32" })
      try {
        expect(getIsTrustedDir(dir)).toBe(true)
      } finally {
        if (platform) Object.defineProperty(process, "platform", platform)
      }
      const original = Object.getOwnPropertyDescriptor(process, "getuid")
      Object.defineProperty(process, "getuid", { value: undefined, configurable: true })
      try {
        expect(getIsTrustedDir(dir)).toBe(true)
      } finally {
        if (original) Object.defineProperty(process, "getuid", original)
      }
    },
  )
})

describe("getIsValidEntry() shapes", () => {
  const getOk = (value: unknown) => getIsValidEntry(value, "left-pad", "1.0.0")

  it("accepts a well-formed entry, and an empty list of alerts", () => {
    expect(getOk(getEntry(score()))).toBe(true)
    expect(getOk(getEntry(score({ alerts: [] })))).toBe(true)
    expect(getOk(getEntry(score({ alerts: [{}, { a: 1 }] })))).toBe(true)
  })

  it("rejects anything that is not an object with an object payload", () => {
    for (const value of [
      null,
      undefined,
      3,
      "x",
      true,
      [],
      {},
      { data: null },
      { data: 3 },
      { data: "x" },
      { data: undefined },
    ])
      expect(getOk(value), String(value)).toBe(false)
  })

  it("needs a numeric savedAt, and every alert to be an object", () => {
    expect(getOk(getEntry(score(), "1"))).toBe(false)
    expect(getOk({ data: score() })).toBe(false)
    expect(getOk(getEntry(score({ alerts: [{}, 1] })))).toBe(false)
    expect(getOk(getEntry(score({ alerts: [1, {}] })))).toBe(false)
    expect(getOk(getEntry(score({ alerts: [null] })))).toBe(false)
    expect(getOk(getEntry(score({ alerts: ["x"] })))).toBe(false)
    expect(getOk(getEntry(score({ alerts: undefined })))).toBe(false)
    expect(getOk(getEntry(score({ package: undefined })))).toBe(false)
  })
})

describe("readCached() and writeCached()", () => {
  const getDir = () => path.join(root, "cache")
  const getTrusted = () => {
    mkdirSync(getDir(), { mode: 0o700 })
    return getDir()
  }

  it("round-trips a score", () => {
    writeCached(getDir(), "left-pad", "1.0.0", score(), 1000)
    expect(readCached(getDir(), "left-pad", "1.0.0", 5000, 2000)).toEqual(score())
  })

  POSIX_ONLY("creates the directory, nested, readable only by its owner", () => {
    const nested = path.join(root, "a", "b", "cache")
    writeCached(nested, "left-pad", "1.0.0", score(), 1)
    expect(readdirSync(nested)).toEqual(["left-pad@1.0.0.json"])
    expect(statSync(nested).mode & 0o777).toBe(0o700)
    expect(statSync(path.join(nested, "left-pad@1.0.0.json")).mode & 0o777).toBe(0o600)
  })

  it("writes the entry as JSON with its time, leaving no temporary file", () => {
    writeCached(getTrusted(), "left-pad", "1.0.0", score(), 1234)
    expect(readdirSync(getDir())).toEqual(["left-pad@1.0.0.json"])
    expect(JSON.parse(readFileSync(path.join(getDir(), "left-pad@1.0.0.json"), "utf8"))).toEqual({
      savedAt: 1234,
      data: score(),
    })
  })

  it("names the file for the package and version, replacing anything unsafe in it", () => {
    writeCached(
      getTrusted(),
      "@scope/pkg",
      "1.0.0-beta+x",
      score({ package: "@scope/pkg", scoredVersion: "1.0.0-beta+x" }),
      1,
    )
    expect(readdirSync(getDir())).toEqual(["@scope_pkg@1.0.0-beta_x.json"])
    writeCached(getDir(), "a b", "1", score({ package: "a b", scoredVersion: "1" }), 1)
    expect(readdirSync(getDir()).sort()).toEqual(["@scope_pkg@1.0.0-beta_x.json", "a_b@1.json"])
  })

  it("treats an entry as fresh up to and including its lifetime, and stale after", () => {
    writeCached(getTrusted(), "left-pad", "1.0.0", score(), 1000)
    expect(readCached(getDir(), "left-pad", "1.0.0", 500, 1500)).toEqual(score())
    expect(readCached(getDir(), "left-pad", "1.0.0", 500, 1501)).toBeUndefined()
    expect(readCached(getDir(), "left-pad", "1.0.0", 500, 1499)).toEqual(score())
    expect(readCached(getDir(), "left-pad", "1.0.0", 500, 400)).toEqual(score())
  })

  it("is absent for an unknown package or version, a file that is not JSON, or a score for something else", () => {
    writeCached(getTrusted(), "left-pad", "1.0.0", score(), 1000)
    expect(readCached(getDir(), "left-pad", "2.0.0", 5000, 1000)).toBeUndefined()
    expect(readCached(getDir(), "other", "1.0.0", 5000, 1000)).toBeUndefined()
    writeFileSync(path.join(getDir(), "broken@1.json"), "{ nope")
    expect(readCached(getDir(), "broken", "1", 5000, 1000)).toBeUndefined()
    writeFileSync(
      path.join(getDir(), "wrong@1.json"),
      JSON.stringify(getEntry(score({ package: "someone-else" }), 1000)),
    )
    expect(readCached(getDir(), "wrong", "1", 5000, 1000)).toBeUndefined()
  })

  POSIX_ONLY("never reads from an untrusted directory, or when there is none", () => {
    writeCached(getTrusted(), "left-pad", "1.0.0", score(), 1000)
    chmodSync(getDir(), 0o777)
    expect(readCached(getDir(), "left-pad", "1.0.0", 5000, 1000)).toBeUndefined()
    expect(readCached(undefined, "left-pad", "1.0.0", 5000, 1000)).toBeUndefined()
  })

  POSIX_ONLY(
    "does not write into an untrusted directory, or when there is none, and never throws",
    () => {
      mkdirSync(getDir(), { mode: 0o700 })
      chmodSync(getDir(), 0o777)
      writeCached(getDir(), "left-pad", "1.0.0", score(), 1)
      expect(readdirSync(getDir())).toEqual([])
      expect(() => writeCached(undefined, "left-pad", "1.0.0", score(), 1)).not.toThrow()
      const blocker = path.join(root, "file")
      writeFileSync(blocker, "x")
      expect(() =>
        writeCached(path.join(blocker, "inside"), "left-pad", "1.0.0", score(), 1),
      ).not.toThrow()
    },
  )
})

describe("getIsPackageSpec()", () => {
  it("takes an npm name, scoped or not, and a semantic version", () => {
    for (const [name, version] of [
      ["left-pad", "1.0.0"],
      ["@scope/pkg.name_x~y", "0.22.0-rc.1+build.5"],
      ["a1", "10.20.30"],
      ["x".repeat(214), "1.0.0"],
    ])
      expect(getIsPackageSpec(name, version), `${name}@${version}`).toBe(true)
  })

  it("refuses what could read as an option or is no npm name or version", () => {
    for (const [name, version] of [
      ["-rf", "1.0.0"],
      ["--registry=https://evil.test", "1.0.0"],
      ["@scope/-x", "1.0.0"],
      ["Upper", "1.0.0"],
      [".hidden", "1.0.0"],
      ["a b", "1.0.0"],
      ["pkg", "latest"],
      ["pkg", "1.0"],
      ["pkg", "-1.0.0"],
      ["x".repeat(215), "1.0.0"],
      [1, "1.0.0"],
      ["pkg", undefined],
      // A list of one text reads as that text once it is turned into one.
      [["pkg"], "1.0.0"],
      ["pkg", ["1.0.0"]],
      ["pkg", "1.0.0 --registry=x"],
    ])
      expect(getIsPackageSpec(name, version), `${String(name)}@${String(version)}`).toBe(false)
  })
})
