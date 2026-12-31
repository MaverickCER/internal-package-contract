// This repository's own Architecture run: what it scans and which modules its orphan rule leaves alone.
import { sync as spawnSync } from "cross-spawn"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

import { describe, expect, it } from "vitest"

import contract from "../repo-contract.config.js"

const ROOT = path.resolve(import.meta.dirname, "..")
const REQUIRE = createRequire(import.meta.url)

interface Rule {
  readonly name: string
  readonly from: { readonly pathNot?: readonly string[] }
}

const CONFIG = REQUIRE(path.join(ROOT, ".dependency-cruiser.cjs")) as {
  readonly forbidden: readonly Rule[]
}
const ORPHAN_RULE = CONFIG.forbidden.find((rule) => rule.name === "no-orphans")
const getExempt = (file: string) =>
  (ORPHAN_RULE?.from.pathNot ?? []).some((pattern) => new RegExp(pattern, "u").test(file))

describe("this repository's Architecture run", () => {
  const run = contract.checks.Architecture?.run as readonly string[]

  it("also scans eslint.config.mjs, so the rules it imports count as used", () => {
    expect(run.slice(0, 7)).toEqual([
      "depcruise",
      "checks",
      "scripts",
      "bin",
      "runtime",
      "config/typedoc-chain.mjs",
      "eslint.config.mjs",
    ])
  })

  it("exempts every file package.json exports, since a consumer imports it and nothing here does", () => {
    expect(getExempt("checks/parts.ts")).toBe(true)
    expect(getExempt("runtime/ci-jobs.ts")).toBe(true)
    expect(getExempt("scripts/check-benchmark-coverage.mjs")).toBe(true)
    expect(getExempt("scripts/documentation/examples.mjs")).toBe(true)
  })

  it("exempts the site's browser assets, which the generated pages load and no module imports", () => {
    expect(getExempt("scripts/site/assets/script.js")).toBe(true)
  })

  it("still reports a file nothing exports or imports", () => {
    expect(getExempt("scripts/documentation/manifest.mjs")).toBe(false)
    expect(getExempt("scripts/check-benchmark-coverage.mjs.bak")).toBe(false)
    expect(getExempt("bin/forgotten.mjs")).toBe(false)
    expect(getExempt("scripts/documentation/examplesXmjs")).toBe(false)
  })

  it("reads every exports shape Node accepts: nested folders under *, fallback lists, null and outside targets", () => {
    const source = readFileSync(path.join(ROOT, ".dependency-cruiser.cjs"), "utf8")
    const getLoaded = (exports: unknown) => {
      const module = { exports: {} as { forbidden?: readonly Rule[] } }
      const getFake = (id: string): unknown =>
        id === "./package.json" ? { exports } : REQUIRE(path.join(ROOT, id))
      new Function("require", "module", source)(getFake, module)
      const rule = module.exports.forbidden?.find((each) => each.name === "no-orphans")
      return (file: string) =>
        (rule?.from.pathNot ?? []).some((pattern) => new RegExp(pattern, "u").test(file))
    }
    const shipped = getLoaded({
      "./x/*": "./lib/*.js",
      "./y": [{ import: "./y.mjs" }, "./y.cjs"],
      "./hidden": null,
      "./dep": "other-package/thing.js",
    })
    expect(shipped("lib/a/b.js")).toBe(true)
    expect(shipped("y.mjs")).toBe(true)
    expect(shipped("y.cjs")).toBe(true)
    expect(shipped("other-package/thing.js")).toBe(false)
    expect(getLoaded("./main.js")("main.js")).toBe(true)
    expect(getLoaded(undefined)("main.js")).toBe(false)
  })

  it("finds no orphan in the repository as it stands", { timeout: 120_000 }, () => {
    const result = spawnSync(path.join(ROOT, "node_modules", ".bin", "depcruise"), run.slice(1), {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 256,
    })
    const output = JSON.parse(result.stdout) as {
      readonly summary: {
        readonly violations: readonly {
          readonly from: string
          readonly rule: { readonly name: string }
        }[]
      }
    }
    expect(
      output.summary.violations.map((violation) => `${violation.from} [${violation.rule.name}]`),
    ).toEqual([])
  })
})
