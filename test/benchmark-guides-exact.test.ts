import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import {
  GUIDES,
  compareGuides,
  getGuideText,
  run,
  syncGuides,
} from "../scripts/benchmark-guides.mjs"

const ROOTS: string[] = []
afterAll(() => {
  for (const root of ROOTS) rmSync(root, { recursive: true, force: true })
})
const getScratch = () => {
  const root = mkdtempSync(path.join(tmpdir(), "ipc-guides-exact-"))
  ROOTS.push(root)
  return root
}
const getCanonical = () => {
  const dir = getScratch()
  for (const guide of GUIDES) writeFileSync(path.join(dir, guide), `canonical ${guide}\n`)
  return dir
}
const getPackageWith = (files: Record<string, string>) => {
  const cwd = getScratch()
  mkdirSync(path.join(cwd, "benchmarks"))
  for (const [name, text] of Object.entries(files))
    writeFileSync(path.join(cwd, "benchmarks", name), text)
  return cwd
}

describe("compareGuides() and syncGuides() against a canonical folder", () => {
  it("is inapplicable, and writes nothing, without a benchmarks folder", () => {
    const cwd = getScratch()
    const source = getCanonical()
    expect(compareGuides(cwd, source)).toEqual({ applicable: false, missing: [], differing: [] })
    expect(syncGuides(cwd, source)).toEqual([])
    expect(() => readFileSync(path.join(cwd, "benchmarks", GUIDES[0]!))).toThrow()
  })

  it("lists missing guides, then differing ones, in guide order", () => {
    const source = getCanonical()
    const cwd = getPackageWith({ [GUIDES[0]!]: "stale" })
    expect(compareGuides(cwd, source)).toEqual({
      applicable: true,
      missing: [GUIDES[1]],
      differing: [GUIDES[0]],
    })
    expect(syncGuides(cwd, source)).toEqual([GUIDES[1], GUIDES[0]])
    for (const guide of GUIDES)
      expect(readFileSync(path.join(cwd, "benchmarks", guide), "utf8")).toBe(
        getGuideText(guide, source),
      )
  })

  it("is satisfied by a copy that matches byte for byte, and not by one that differs in a single character", () => {
    const source = getCanonical()
    const same = getPackageWith(
      Object.fromEntries(GUIDES.map((guide) => [guide, getGuideText(guide, source)])),
    )
    expect(compareGuides(same, source)).toEqual({ applicable: true, missing: [], differing: [] })
    expect(syncGuides(same, source)).toEqual([])
    const off = getPackageWith(
      Object.fromEntries(GUIDES.map((guide) => [guide, getGuideText(guide, source).slice(0, -1)])),
    )
    expect(compareGuides(off, source).differing).toEqual([...GUIDES])
  })
})

describe("run()", () => {
  it("writes a JSON verdict by default", () => {
    const cwd = getPackageWith({})
    const written: string[] = []
    run([], cwd, (t) => written.push(t))
    expect(written).toEqual([JSON.stringify({ ok: true, ...compareGuides(cwd) })])
    expect(JSON.parse(written[0] ?? "")).toMatchObject({
      ok: true,
      applicable: true,
      missing: [...GUIDES],
      differing: [],
    })
    const none: string[] = []
    run(["--check"], getScratch(), (t) => none.push(t))
    expect(JSON.parse(none[0] ?? "")).toEqual({
      ok: true,
      applicable: false,
      missing: [],
      differing: [],
    })
  })

  it("copies the canonical guides on --write, and says which, then that nothing is left to do", () => {
    const cwd = getPackageWith({ [GUIDES[0]!]: "stale" })
    const written: string[] = []
    run(["--write"], cwd, (t) => written.push(t))
    expect(written).toEqual([`Updated ${GUIDES[1]}, ${GUIDES[0]}.\n`])
    const again: string[] = []
    run(["--write"], cwd, (t) => again.push(t))
    expect(again).toEqual(["Benchmark guides are already identical to the canonical ones.\n"])
    const none: string[] = []
    run(["--write"], getScratch(), (t) => none.push(t))
    expect(none).toEqual(["Benchmark guides are already identical to the canonical ones.\n"])
  })
})
