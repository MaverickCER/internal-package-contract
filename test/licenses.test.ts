// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { evaluateLicenses, getLicensePolicy } from "../scripts/licenses.mjs"

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-licenses-"))
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

type Entry = {
  manifest: { version?: unknown; license?: unknown } & Record<string, unknown>
  lock?: Record<string, unknown>
  installed?: boolean
}

/** A package with a v3 lockfile and the installed manifests of the entries given, keyed by lockfile path. */
const getPackageWith = (entries: Record<string, Entry>, lockfileVersion = 3) => {
  const packages: Record<string, unknown> = { "": { name: "root", version: "1.0.0" } }
  for (const [key, entry] of Object.entries(entries)) {
    packages[key] = {
      version: entry.manifest.version,
      ...(typeof entry.manifest.license === "string" ? { license: entry.manifest.license } : {}),
      ...entry.lock,
    }
    if (entry.installed === false) continue
    mkdirSync(path.join(cwd, key), { recursive: true })
    writeFileSync(path.join(cwd, key, "package.json"), JSON.stringify(entry.manifest))
  }
  writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "root", version: "1.0.0" }))
  writeFileSync(
    path.join(cwd, "package-lock.json"),
    JSON.stringify({ name: "root", lockfileVersion, packages }),
  )
}
const getPkg = (
  name: string,
  version: string,
  license?: unknown,
  extra: Record<string, unknown> = {},
) => ({
  manifest: { name, version, ...(license === undefined ? {} : { license }), ...extra },
})
const OSI = { licenses: { osi: true } }
const getUnapproved = (configuration: unknown) =>
  evaluateLicenses(cwd, configuration).unapproved.map(
    (entry) => `${entry.name}@${entry.version}: ${String(entry.license)}`,
  )

describe("getLicensePolicy()", () => {
  it("reads .licensee.json when the package has one", () => {
    writeFileSync(path.join(cwd, ".licensee.json"), JSON.stringify({ licenses: { spdx: ["MIT"] } }))
    expect(getLicensePolicy(cwd)).toEqual({
      source: ".licensee.json",
      configuration: { licenses: { spdx: ["MIT"] } },
    })
  })

  it("uses OSI approval alone, with no corrections and no packages, when there is none (licensee --osi)", () => {
    expect(getLicensePolicy(cwd)).toEqual({
      source: "--osi",
      configuration: { licenses: { osi: true }, packages: {}, corrections: false },
    })
  })

  it("refuses a .licensee.json that is not JSON, and says what to do", () => {
    writeFileSync(path.join(cwd, ".licensee.json"), "{")
    expect(() => getLicensePolicy(cwd)).toThrow(/\.licensee\.json is not JSON\. Fix it/)
  })
})

describe("evaluateLicenses()", () => {
  it("approves an OSI license and names one that is not", () => {
    getPackageWith({
      "node_modules/a": getPkg("a", "1.0.0", "MIT"),
      "node_modules/b": getPkg("b", "2.0.0", "LicenseRef-Proprietary"),
    })
    expect(getUnapproved(OSI)).toEqual(["b@2.0.0: LicenseRef-Proprietary"])
    expect(evaluateLicenses(cwd, OSI).evaluated).toBe(2)
  })

  it("approves an expression only when the allowlist satisfies it", () => {
    getPackageWith({
      "node_modules/a": getPkg("a", "1.0.0", "(MIT OR GPL-3.0-only)"),
      "node_modules/b": getPkg("b", "1.0.0", "(MIT AND LicenseRef-X)"),
    })
    expect(getUnapproved({ licenses: { spdx: ["MIT"] } })).toEqual([
      "b@1.0.0: (MIT AND LicenseRef-X)",
    ])
  })

  it("leaves out what only development needs, and keeps what is optional or development-optional", () => {
    getPackageWith({
      "node_modules/dev": { ...getPkg("dev", "1.0.0", "LicenseRef-X"), lock: { dev: true } },
      "node_modules/opt": { ...getPkg("opt", "1.0.0", "LicenseRef-X"), lock: { optional: true } },
      "node_modules/devopt": {
        ...getPkg("devopt", "1.0.0", "LicenseRef-X"),
        lock: { devOptional: true },
      },
    })
    expect(getUnapproved(OSI)).toEqual(["devopt@1.0.0: LicenseRef-X", "opt@1.0.0: LicenseRef-X"])
  })

  it("skips an entry that is not installed, such as another platform's binary, and a link", () => {
    getPackageWith({
      "node_modules/@esbuild/win32-x64": {
        ...getPkg("@esbuild/win32-x64", "1.0.0", "LicenseRef-X"),
        installed: false,
      },
      "node_modules/linked": {
        ...getPkg("linked", "1.0.0", "LicenseRef-X"),
        lock: { link: true, resolved: "packages/linked" },
      },
    })
    expect(evaluateLicenses(cwd, OSI)).toEqual({ evaluated: 0, unapproved: [] })
  })

  it("names a package once for each name and version, however many copies it has", () => {
    getPackageWith({
      "node_modules/x": getPkg("x", "1.0.0", "LicenseRef-X"),
      "node_modules/y/node_modules/x": getPkg("x", "1.0.0", "LicenseRef-X"),
      "node_modules/y": getPkg("y", "1.0.0", "MIT"),
    })
    expect(getUnapproved(OSI)).toEqual(["x@1.0.0: LicenseRef-X"])
  })

  it("fails a missing license, a non-string one and one that is not SPDX", () => {
    getPackageWith({
      "node_modules/none": getPkg("none", "1.0.0"),
      "node_modules/object": getPkg("object", "1.0.0", { type: "MIT" }),
      "node_modules/prose": getPkg("prose", "1.0.0", "see LICENSE file"),
    })
    expect(getUnapproved(OSI)).toEqual([
      "none@1.0.0: undefined",
      "object@1.0.0: [object Object]",
      "prose@1.0.0: see LICENSE file",
    ])
  })

  it("approves a package the allowlist names within its range, and only within it", () => {
    getPackageWith({
      "node_modules/argparse": getPkg("argparse", "3.0.2", "LicenseRef-X"),
      "node_modules/other": getPkg("other", "4.0.0", "LicenseRef-X"),
    })
    expect(
      getUnapproved({
        licenses: { osi: true },
        packages: { argparse: "3.0.2 - 3.0.3", other: "<4" },
      }),
    ).toEqual(["other@4.0.0: LicenseRef-X"])
  })

  it("approves by Blue Oak rating, counting every rating up to the one named", () => {
    getPackageWith({
      "node_modules/gold": getPkg("gold", "1.0.0", "BSD-2-Clause-Patent"),
      "node_modules/lead": getPkg("lead", "1.0.0", "WTFPL"),
    })
    expect(getUnapproved({ licenses: { blueOak: "gold" } })).toEqual(["lead@1.0.0: WTFPL"])
  })

  it("applies the crowdsourced corrections only when corrections are on", () => {
    getPackageWith({
      "node_modules/fix": getPkg("fix", "1.0.0", undefined, { licenses: [{ type: "MIT" }] }),
    })
    expect(getUnapproved({ licenses: { osi: true }, corrections: false })).toEqual([
      "fix@1.0.0: undefined",
    ])
    expect(getUnapproved({ licenses: { osi: true }, corrections: true })).toEqual([])
  })

  it("approves what an ignore rule names by prefix, scope or author", () => {
    getPackageWith({
      "node_modules/acme-a": getPkg("acme-a", "1.0.0", "LicenseRef-X"),
      "node_modules/@team/b": getPkg("@team/b", "1.0.0", "LicenseRef-X"),
      "node_modules/c": getPkg("c", "1.0.0", "LicenseRef-X", { author: { name: "Jo Doe" } }),
      "node_modules/d": getPkg("d", "1.0.0", "LicenseRef-X"),
    })
    expect(
      getUnapproved({
        licenses: { osi: true },
        ignore: [{ prefix: "ACME-" }, { scope: "team" }, { author: "jo doe" }],
      }),
    ).toEqual(["d@1.0.0: LicenseRef-X"])
  })

  it("refuses a package without a v2 or v3 lockfile, and says what to run", () => {
    expect(() => evaluateLicenses(cwd, OSI)).toThrow(/no package-lock\.json.*Run `npm install`/)
    getPackageWith({}, 1)
    expect(() => evaluateLicenses(cwd, OSI)).toThrow(/lockfileVersion 1.*Run `npm install`/)
  })

  it("refuses a configuration licensee refuses, and says what to fix", () => {
    getPackageWith({})
    expect(() => evaluateLicenses(cwd, { packages: {} })).toThrow(/needs a "licenses" object/)
    expect(() => evaluateLicenses(cwd, { licenses: { blueOak: "mithril" } })).toThrow(
      /Blue Oak rating "mithril"/,
    )
    expect(() => evaluateLicenses(cwd, { licenses: {} })).toThrow(
      /allows no license and no package/,
    )
  })
})
