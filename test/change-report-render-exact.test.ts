// The sections render.mjs adds for the API and surface checks, benchmark movement, bundle size and the managed
// files, pinned line by line: each section's heading, blank lines, table header and every boundary of its rules.
import { describe, expect, it } from "vitest"
import { render } from "../scripts/report/render.mjs"

const BASE = {
  package: "p",
  version: undefined,
  base: "main",
  head: "",
  files: [],
  changesets: [],
  exceptions: [],
  decisions: [],
  dependencies: [],
  checks: undefined,
}

/** @returns the lines of the rendered report from `heading` up to the next `## ` heading or the end. */
function getSection(text: string, heading: string): string[] {
  const lines = text.split("\n")
  const start = lines.indexOf(heading)
  expect(start).toBeGreaterThanOrEqual(0)
  const next = lines.findIndex((line, index) => index > start && line.startsWith("## "))
  return lines.slice(start, next === -1 ? undefined : next)
}

const getBench = (percent: number, spreadMs?: number) => ({
  suite: "s",
  group: "g",
  tier: "t",
  from: 1,
  to: 1 + percent / 100,
  percent,
  spreadMs,
})

describe("render: the API and surface sections", () => {
  it("quotes a message of 12 lines whole, a blank line as a bare quote mark", () => {
    const text = ["a", "", ...Array.from({ length: 10 }, (_, i) => `l${String(i)}`)].join("\n")
    const out = render({ ...BASE, contracts: [{ check: "ApiContract", outcome: "fail", text }] })
    expect(getSection(out, "## Public API")).toEqual([
      "## Public API",
      "",
      "`ApiContract` (fail):",
      "",
      "> a",
      ">",
      ...Array.from({ length: 10 }, (_, i) => `> l${String(i)}`),
      "",
    ])
  })

  it("cuts a message of 13 lines after 12 and points at the full report after a blank quote line", () => {
    const text = Array.from({ length: 13 }, (_, i) => `l${String(i)}`).join("\n")
    const out = render({
      ...BASE,
      contracts: [{ check: "SurfaceContract", outcome: "pass", text }],
    })
    expect(getSection(out, "## Command-line surface")).toEqual([
      "## Command-line surface",
      "",
      "`SurfaceContract` (pass):",
      "",
      ...Array.from({ length: 12 }, (_, i) => `> l${String(i)}`),
      ">",
      "> The rest is in reports/contract/report.json.",
      "",
    ])
  })
})

describe("render: benchmark movement", () => {
  it("signs a rise, leaves no sign on no change or a fall, and names a missing spread", () => {
    const out = render({ ...BASE, benchmarks: [getBench(5, 0.25), getBench(0), getBench(-2.5)] })
    expect(getSection(out, "## Benchmark movement")).toEqual([
      "## Benchmark movement",
      "",
      "| Suite | Group | Tier | Before | After | Change | Run spread |",
      "|---|---|---|---|---|---|---|",
      "| s | g | t | 1.000 ms | 1.050 ms | +5.0% | 0.250 ms |",
      "| s | g | t | 1.000 ms | 1.000 ms | 0.0% | not recorded |",
      "| s | g | t | 1.000 ms | 0.975 ms | -2.5% | not recorded |",
      "",
      "A change inside the run spread is noise.",
      "",
    ])
  })

  it("shows 20 moves whole, and of 21 shows the first 20 and says so", () => {
    const twenty = getSection(
      render({ ...BASE, benchmarks: Array.from({ length: 20 }, () => getBench(1, 0)) }),
      "## Benchmark movement",
    )
    expect(twenty).toHaveLength(2 + 2 + 20 + 3)
    expect(twenty.slice(-3)).toEqual(["", "A change inside the run spread is noise.", ""])
    const many = getSection(
      render({ ...BASE, benchmarks: Array.from({ length: 21 }, () => getBench(1, 0)) }),
      "## Benchmark movement",
    )
    expect(many).toHaveLength(2 + 2 + 20 + 3)
    expect(many.slice(-3)).toEqual([
      "",
      "The 20 largest moves of 21; each suite's benchmarks/<suite>/results.json holds them all. A change inside the run spread is noise.",
      "",
    ])
  })

  it("leaves the section out when nothing moved", () => {
    expect(render({ ...BASE, benchmarks: [] })).not.toContain("## Benchmark movement")
  })
})

describe("render: bundle size", () => {
  it("signs a growth, leaves no sign on no change or a shrink, and names a missing base figure", () => {
    const out = render({
      ...BASE,
      sizes: [
        { label: "up", gzipBytes: 1200, budget: 5000, before: 1000 },
        { label: "same", gzipBytes: 300, budget: 400, before: 300 },
        { label: "down", gzipBytes: 250, budget: 400, before: 300 },
        { label: "new", gzipBytes: 100, budget: 200, before: undefined },
      ],
    })
    expect(getSection(out, "## Bundle size (gzip)")).toEqual([
      "## Bundle size (gzip)",
      "",
      "| Entry | Now | Budget | Change |",
      "|---|---|---|---|",
      "| up | 1200 B | 5000 B | +200 B |",
      "| same | 300 B | 400 B | 0 B |",
      "| down | 250 B | 400 B | -50 B |",
      "| new | 100 B | 200 B | no figure on the base |",
      "",
    ])
  })
})

describe("render: the files the standard manages", () => {
  it("lists each with its status and says how to compare it", () => {
    const out = render({
      ...BASE,
      managed: [
        { path: "SUPPORT.md", status: "A" },
        { path: ".github/workflows/release.yml", status: "M" },
      ],
    })
    expect(getSection(out, "## Files the standard manages")).toEqual([
      "## Files the standard manages",
      "",
      "- `SUPPORT.md` (A)",
      "- `.github/workflows/release.yml` (M)",
      "",
      "Run `internal-package-contract sync` to see how each differs from the standard's copy.",
      "",
    ])
  })
})
