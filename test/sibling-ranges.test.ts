// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  getIsSibling,
  getRangeAdmits,
  getSiblingNames,
  getSiblingRangeProblems,
} from "../scripts/sibling-ranges.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const getPkg = (sections: Record<string, Record<string, string>>): string =>
  JSON.stringify({ name: "x", ...sections })

describe("getIsSibling", () => {
  it("counts every @maverickcer package and the unscoped siblings, and nothing else", () => {
    expect(getIsSibling("@maverickcer/env-cap")).toBe(true)
    expect(getIsSibling("repo-contract")).toBe(true)
    expect(getIsSibling("data-cap")).toBe(true)
    expect(getIsSibling("yaml")).toBe(false)
    expect(getIsSibling("@maverickcer-other/x")).toBe(false)
  })
})

describe("getRangeAdmits", () => {
  it("reads a caret below 1.0.0 as the minor line, the way npm does", () => {
    expect(getRangeAdmits("^0.9.0", "0.9.4")).toBe(true)
    expect(getRangeAdmits("^0.9.0", "0.10.2")).toBe(false)
    expect(getRangeAdmits("^0.0.3", "0.0.4")).toBe(false)
  })
  it("reads a caret from 1.0.0 up as the major line", () => {
    expect(getRangeAdmits("^1.2.0", "1.9.0")).toBe(true)
    expect(getRangeAdmits("^1.2.0", "2.0.0")).toBe(false)
    expect(getRangeAdmits("^1.2.0", "1.1.9")).toBe(false)
  })
  it("reads a tilde as the minor line, and an exact version as itself", () => {
    expect(getRangeAdmits("~0.15.0", "0.15.3")).toBe(true)
    expect(getRangeAdmits("~0.15.0", "0.16.0")).toBe(false)
    expect(getRangeAdmits("0.8.0", "0.8.0")).toBe(true)
    expect(getRangeAdmits("0.8.0", "0.8.1")).toBe(false)
  })
  it("answers undefined for a form it cannot judge, so the caller fails rather than guesses", () => {
    expect(getRangeAdmits(">=0.9.0", "0.10.0")).toBeUndefined()
    expect(getRangeAdmits("^0.9.0 || ^0.10.0", "0.10.0")).toBeUndefined()
    expect(getRangeAdmits("^0.9.0", "0.10.0-rc.1")).toBeUndefined()
  })
})

describe("getRangeAdmits, form by form", () => {
  it("reads numbers of any length, and space around the range", () => {
    expect(getRangeAdmits(" ^10.20.30 ", "10.21.0")).toBe(true)
    expect(getRangeAdmits("10.20.30", "10.20.30")).toBe(true)
    expect(getRangeAdmits("10.20.30", "10.20.31")).toBe(false)
  })

  it("keeps a tilde to its minor line, and a caret below 0.1.0 to its patch", () => {
    expect(getRangeAdmits("~1.2.3", "1.2.9")).toBe(true)
    expect(getRangeAdmits("~1.2.3", "1.3.0")).toBe(false)
    expect(getRangeAdmits("^0.0.3", "0.0.3")).toBe(true)
    expect(getRangeAdmits("^0.0.3", "0.0.4")).toBe(false)
  })

  it("does not judge text before a version, or a mark at the end", () => {
    for (const range of ["v1.2.3", "^v1.2.3", "1.2.3^", "1.2.3~", ">=1.2.3"])
      expect(getRangeAdmits(range, "1.2.3"), range).toBeUndefined()
    expect(getRangeAdmits("^1.2.3", "v1.2.3")).toBeUndefined()
  })
})

describe("getSiblingRangeProblems", () => {
  it("names a sibling with no known version once, and keeps the way each range is written in the fix", () => {
    const exact = { dependencies: { a: "1.0.0" }, devDependencies: { a: " ~1.0.0" } }
    const siblings = ["a"]
    expect(getSiblingRangeProblems(getPkg(exact), {}, { siblings })).toEqual([
      'The latest published version of "a" is unknown, so its range cannot be judged. Check that `npm view a version` answers, then run this again.',
    ])
    expect(getSiblingRangeProblems(getPkg(exact), { a: "2.0.0" }, { siblings })).toEqual([
      'package.json dependencies "a" is "1.0.0", which excludes 2.0.0, the latest published version. Change it to "2.0.0", run npm install, then run this again.',
      'package.json devDependencies "a" is " ~1.0.0", which excludes 2.0.0, the latest published version. Change it to "~2.0.0", run npm install, then run this again.',
    ])
  })

  it("ignores a dependency whose range is not text", () => {
    const odd = JSON.stringify({ dependencies: { a: 1 } })
    expect(getSiblingRangeProblems(odd, { a: "2.0.0" }, { siblings: ["a"] })).toEqual([])
  })

  it("names each sibling whose range excludes the latest published version, with the range to write", () => {
    const text = getPkg({
      dependencies: { "data-cap": "^0.9.0", yaml: "^2.0.0" },
      devDependencies: { "repo-contract": "~0.15.0" },
    })
    expect(
      getSiblingRangeProblems(text, { "data-cap": "0.10.2", "repo-contract": "0.16.0" }),
    ).toEqual([
      'package.json dependencies "data-cap" is "^0.9.0", which excludes 0.10.2, the latest published version. Change it to "^0.10.2", run npm install, then run this again.',
      'package.json devDependencies "repo-contract" is "~0.15.0", which excludes 0.16.0, the latest published version. Change it to "~0.16.0", run npm install, then run this again.',
    ])
  })
  it("passes when every sibling range admits the latest version", () => {
    const text = getPkg({ dependencies: { "@maverickcer/env-cap": "^0.8.0" } })
    expect(getSiblingRangeProblems(text, { "@maverickcer/env-cap": "0.8.0" })).toEqual([])
  })
  it("fails closed when the latest version of a sibling is unknown, or its range cannot be judged", () => {
    const text = getPkg({
      dependencies: { "data-cap": "^0.10.0" },
      peerDependencies: { "repo-contract": ">=0.16" },
    })
    expect(getSiblingRangeProblems(text, { "repo-contract": "0.16.0" })).toEqual([
      'The latest published version of "data-cap" is unknown, so its range cannot be judged. Check that `npm view data-cap version` answers, then run this again.',
      'package.json peerDependencies "repo-contract" is ">=0.16", a form this check cannot judge. Write it as ^x.y.z, ~x.y.z or x.y.z, then run this again.',
    ])
  })
  it("leaves a git or file dependency to PinConsistency, which judges those pins", () => {
    const text = getPkg({
      devDependencies: { "@maverickcer/internal-package-contract": "github:MaverickCER/x#v1.0.0" },
    })
    expect(getSiblingRangeProblems(text, {})).toEqual([])
    expect(getSiblingNames(text)).toEqual([])
  })
  it("lists each sibling once, from every dependency section", () => {
    const text = getPkg({
      dependencies: { "data-cap": "^0.10.0" },
      peerDependencies: { "data-cap": "^0.10.0" },
      optionalDependencies: { "@maverickcer/env-cap": "^0.8.0" },
      devDependencies: { "repo-contract": "~0.16.0", vitest: "^4.0.0" },
    })
    expect(getSiblingNames(text)).toEqual(["@maverickcer/env-cap", "data-cap", "repo-contract"])
  })
})

describe("the release workflow", () => {
  it("runs the sibling-range gate before it publishes", () => {
    const text = readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8")
    const gate = text.indexOf("node scripts/check-sibling-ranges.mjs")
    expect(gate).toBeGreaterThan(-1)
    const publish = text.indexOf("run: npm publish")
    expect(publish).toBeGreaterThan(-1)
    expect(gate).toBeLessThan(publish)
  })
})
