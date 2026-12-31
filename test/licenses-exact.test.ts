import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { evaluateLicenses } from "../scripts/licenses.mjs"

// The edges of licensee's rules: each part of a rule on its own, wrong settings, and what the lockfile must be.

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-licenses-exact-"))
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

type Manifest = { name: string; version: string } & Record<string, unknown>
const install = (manifests: Manifest[], lockfileVersion: unknown = 3) => {
  const packages: Record<string, unknown> = { "": {} }
  for (const manifest of manifests) {
    const key = `node_modules/${manifest.name}`
    packages[key] = { version: manifest.version }
    mkdirSync(path.join(cwd, key), { recursive: true })
    writeFileSync(path.join(cwd, key, "package.json"), JSON.stringify(manifest))
  }
  writeFileSync(path.join(cwd, "package-lock.json"), JSON.stringify({ lockfileVersion, packages }))
}
const getUnapproved = (configuration: unknown) => evaluateLicenses(cwd, configuration).unapproved
const getNames = (configuration: unknown) => getUnapproved(configuration).map(({ name }) => name)
const getPrivate = (name: string, extra: Record<string, unknown> = {}): Manifest => ({
  name,
  version: "1.0.0",
  license: "LicenseRef-X",
  ...extra,
})
const OSI = { osi: true }

describe("the settings", () => {
  it("must be an object with a licenses object", () => {
    install([])
    for (const configuration of [null, "x", {}, { licenses: null }])
      expect(() => evaluateLicenses(cwd, configuration)).toThrow(
        new Error(
          '.licensee.json needs a "licenses" object. Add one, such as { "licenses": { "osi": true } }.',
        ),
      )
  })

  it("list the Blue Oak ratings there are when one does not exist", () => {
    install([])
    expect(() => evaluateLicenses(cwd, { licenses: { blueOak: "mithril" } })).toThrow(
      new Error(
        '.licensee.json names the Blue Oak rating "mithril", which does not exist. Use one of Model, Gold, Silver, Bronze, Lead.',
      ),
    )
  })

  it("map package names to version ranges, or leave packages out", () => {
    install([])
    for (const packages of [null, "x", { a: 1 }, { a: "1.0.0", b: null }])
      expect(() => evaluateLicenses(cwd, { licenses: OSI, packages })).toThrow(
        new Error(
          '.licensee.json: "packages" must map each package name to a version range. Fix it.',
        ),
      )
    expect(evaluateLicenses(cwd, { licenses: {}, packages: { a: "1.0.0" } })).toEqual({
      evaluated: 0,
      unapproved: [],
    })
  })

  it("allow single licenses only: an expression in the allowlist allows nothing", () => {
    install([{ name: "a", version: "1.0.0", license: "MIT" }])
    expect(() => evaluateLicenses(cwd, { licenses: { spdx: ["MIT OR ISC", "not spdx"] } })).toThrow(
      new Error(
        '.licensee.json allows no license and no package. Add licenses (such as "osi": true) or packages.',
      ),
    )
  })

  it("add each kind of allowed license to the others", () => {
    install([
      { name: "listed", version: "1.0.0", license: "WTFPL" },
      { name: "model", version: "1.0.0", license: "BlueOak-1.0.0" },
      { name: "open", version: "1.0.0", license: "GPL-3.0-only" },
    ])
    const spdx = ["WTFPL"]
    expect(getNames({ licenses: { spdx } })).toEqual(["model", "open"])
    expect(getNames({ licenses: { spdx, blueOak: "MODEL" } })).toEqual(["open"])
    expect(getNames({ licenses: { spdx, blueOak: "model", osi: true } })).toEqual([])
  })
})

describe("the lockfile", () => {
  it("is version 2 or later, as a number", () => {
    install([getPrivate("a")], 2)
    expect(getNames({ licenses: OSI })).toEqual(["a"])
    for (const version of [1, "3", null]) {
      install([], version)
      expect(() => evaluateLicenses(cwd, { licenses: OSI })).toThrow(
        new Error(
          `package-lock.json has lockfileVersion ${String(version)}, which does not list each installed package. Run \`npm install\` with npm 7 or later to write a v3 lockfile, then run the contract again.`,
        ),
      )
    }
  })
})

describe("an ignore rule", () => {
  it("matches by a non-empty text only, each kind on its own", () => {
    install([getPrivate("a", { author: "Jo Doe" }), getPrivate("@5/b"), getPrivate("@/c")])
    const getIgnoring = (rule: unknown) => getNames({ licenses: OSI, ignore: [rule] })
    const ALL = ["@/c", "@5/b", "a"]
    for (const rule of [
      { prefix: "" },
      { scope: "" },
      { author: "" },
      { prefix: 5 },
      { scope: 5 },
      { author: 5 },
      null,
      "a",
      {},
    ])
      expect(getIgnoring(rule), JSON.stringify(rule)).toEqual(ALL)
    expect(getIgnoring({ prefix: "A" })).toEqual(["@/c", "@5/b"])
    expect(getIgnoring({ scope: "5" })).toEqual(["@/c", "a"])
    expect(getIgnoring({ author: "DOE" })).toEqual(["@/c", "@5/b"])
  })

  it("reads an author's name, email and URL, and passes over what is not text", () => {
    install([
      getPrivate("by-email", { author: { name: 5, email: "jo@example.com" } }),
      getPrivate("by-name", { author: { name: "Jo" } }),
      getPrivate("by-url", { author: { url: "https://example.com/JO" } }),
      getPrivate("other", { author: { name: "Al" } }),
      getPrivate("unknown", { author: null }),
    ])
    expect(getNames({ licenses: OSI, ignore: [{ author: "jo" }] })).toEqual(["other", "unknown"])
  })
})

describe("one package", () => {
  it("is approved by its own entry in packages, not by another's", () => {
    install([getPrivate("a"), getPrivate("b")])
    expect(getNames({ licenses: OSI, packages: { a: "^1.0.0", c: "^1.0.0" } })).toEqual(["b"])
  })

  it("takes the crowdsourced license of its exact name and version, or none", () => {
    install([
      { name: "pm2", version: "0.5.2" },
      { name: "browser-sync", version: "99.0.0" },
      { name: "nobody-corrects-this", version: "0.5.2" },
    ])
    expect(getUnapproved({ licenses: { spdx: ["MIT"] }, corrections: true })).toEqual([
      { name: "browser-sync", version: "99.0.0", license: undefined },
      { name: "nobody-corrects-this", version: "0.5.2", license: undefined },
      { name: "pm2", version: "0.5.2", license: "Apache-2.0" },
    ])
  })

  it("is not approved when its license is not text", () => {
    install([
      { name: "a", version: "1.0.0", license: ["MIT"] },
      { name: "b", version: "1.0.0", license: "" },
      { name: "c", version: "1.0.0", license: { type: "MIT" } },
      { name: "d", version: "1.0.0", license: null },
    ])
    expect(getUnapproved({ licenses: OSI }).map(({ license }) => license)).toEqual([
      ["MIT"],
      "",
      { type: "MIT" },
      null,
    ])
  })
})
