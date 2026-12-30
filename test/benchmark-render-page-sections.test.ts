import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { buildPageModel, escapeHtml, renderHtml } from "../scripts/benchmark/render-page.mjs"

const COPY = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../scripts/benchmark/page-copy.json"), "utf8"),
) as {
  purpose: {
    heading: string
    why: string[]
    shows: { heading: string; items: string[] }
    doesNotShow: { heading: string; items: string[] }
  }
  interpretation: { heading: string; items: string[] }
  groups: Record<string, string>
  badges: { derived: string; poorFit: string }
  packageCost: {
    heading: string
    intro: string
    formula: string
    noise: string
    withinNoise: string
    columns: Record<string, string>
  }
}

let dir: string
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-page-sections-"))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const getM = (medianMs: number, n: number, extra: Record<string, unknown> = {}) => ({
  medianMs,
  inputs: { variable: n },
  ...extra,
})
const getEntry = (i: number, over: Record<string, unknown> = {}) => ({
  timestamp: `2026-01-0${String(i + 1)}T00:00:00.000Z`,
  gitCommit: `c0ffee${String(i)}`.padEnd(40, "0"),
  runner: "GitHub Actions",
  cpuModel: "EPYC 7763",
  versions: {},
  measurements: {
    "end-to-end:baseline": { n20: getM(0.5, 20), n40: getM(1, 40), n80: getM(0.001, 80) },
    "end-to-end:with-package": { n20: getM(0.75, 20), n40: getM(1.5, 40), n80: getM(0.01, 80) },
    "end-to-end:overhead": { n20: getM(0.25, 20), n40: getM(0.5, 40) },
    "fn:parse": { n20: getM(1, 20, { stdDevMs: 0.1 }), n40: getM(2, 40, { stdDevMs: 0.4 }) },
  },
  ...over,
})
const getPage = async (entries: unknown[], name = "h.json") => {
  const file = path.join(dir, name)
  writeFileSync(file, JSON.stringify({ historySchemaVersion: 2, entries }))
  const model = await buildPageModel({ histories: [`Runtime|${file}`], maxEntries: 50 })
  return { model, html: renderHtml({ ...model, generatedAt: "2026-03-01T00:00:00.000Z" }) }
}

describe("the purpose and interpretation sections", () => {
  it("state why the benchmarks exist, what they show and what they do not", async () => {
    const { html } = await getPage([getEntry(0)])
    for (const text of [
      COPY.purpose.heading,
      ...COPY.purpose.why,
      COPY.purpose.shows.heading,
      ...COPY.purpose.shows.items,
      COPY.purpose.doesNotShow.heading,
      ...COPY.purpose.doesNotShow.items,
      COPY.interpretation.heading,
      ...COPY.interpretation.items,
    ]) {
      expect(html, text).toContain(escapeHtml(text))
    }
  })
  it("no longer claims that overhead is trustworthy regardless of machine", async () => {
    const { html } = await getPage([getEntry(0)])
    expect(html).not.toContain("trustworthy regardless of machine")
    expect(html).not.toContain("not comparable machine-to-machine")
  })
  it("comes before the first chart", async () => {
    const { html } = await getPage([getEntry(0)])
    expect(html.indexOf(COPY.purpose.heading)).toBeGreaterThan(0)
    expect(html.indexOf(COPY.purpose.heading)).toBeLessThan(html.indexOf('class="category"'))
  })
})

describe("group definitions", () => {
  it("explains each kind of group on its own card", async () => {
    const { html } = await getPage([getEntry(0)])
    for (const kind of ["baseline", "with-package", "derived-overhead", "function"]) {
      expect(html, kind).toContain(escapeHtml(COPY.groups[kind]!))
    }
  })
  it("says nothing for a group it does not recognise", async () => {
    const { html } = await getPage([
      getEntry(0, { measurements: { custom: { n20: getM(1, 20), n40: getM(2, 40) } } }),
    ])
    for (const text of Object.values(COPY.groups)) expect(html).not.toContain(escapeHtml(text))
  })
})

describe("the derived overhead group", () => {
  it("is never given a complexity class, and is badged as derived", async () => {
    const { model, html } = await getPage([getEntry(0), getEntry(1)])
    const group = model.categories[0]!.groups.find((g) => g.group === "end-to-end:overhead")!
    expect(group.complexityClass).toBeNull()
    expect(group.reason).toBe("derived")
    expect(html).toContain(escapeHtml(COPY.badges.derived))
  })
  it("leaves the measured groups classified", async () => {
    const { model } = await getPage([getEntry(0), getEntry(1)])
    const group = model.categories[0]!.groups.find((g) => g.group === "fn:parse")!
    expect(group.complexityClass).not.toBeNull()
  })
})

describe("the poor-fit badge", () => {
  it("lists the usual causes", async () => {
    const getWobbly = (n: number, ms: number) => getM(ms, n)
    const { html } = await getPage([
      getEntry(0, {
        measurements: {
          "fn:wobble": {
            a: getWobbly(10, 1),
            b: getWobbly(20, 50),
            c: getWobbly(40, 2),
            d: getWobbly(80, 60),
            e: getWobbly(160, 1),
          },
        },
      }),
    ])
    expect(html).toContain(escapeHtml(COPY.badges.poorFit))
  })
})

describe("what the package adds", () => {
  it("shows baseline, with-package and the difference side by side, with the formula", async () => {
    const { html } = await getPage([getEntry(0)])
    expect(html).toContain(escapeHtml(COPY.packageCost.heading))
    expect(html).toContain(escapeHtml(COPY.packageCost.intro))
    expect(html).toContain(escapeHtml(COPY.packageCost.formula))
    expect(html).toContain(escapeHtml(COPY.packageCost.noise))
    for (const label of Object.values(COPY.packageCost.columns))
      expect(html).toContain(escapeHtml(label))
    // n20: 0.500 ms -> 0.750 ms, +0.250 ms, +50.0%
    expect(html).toContain(
      "<td>20</td><td>0.500 ms</td><td>0.750 ms</td><td>+0.250 ms</td><td>+50.0%</td>",
    )
    expect(html).toContain(
      "<td>40</td><td>1.00 ms</td><td>1.50 ms</td><td>+0.500 ms</td><td>+50.0%</td>",
    )
  })
  it("writes the header cells and the rows with nothing between them", async () => {
    const { html } = await getPage([getEntry(0)])
    expect(html).toContain('</th><th scope="col">')
    expect(html).not.toMatch(/<\/th>[^<]+<th/)
    expect(html).toContain("</td></tr><tr><td>40</td>")
  })
  it("says 'within timer noise' instead of a percentage for a baseline below the floor", async () => {
    const { html } = await getPage([getEntry(0)])
    expect(html).toContain(
      `<td>80</td><td>0.001 ms</td><td>0.010 ms</td><td>+0.009 ms</td><td>${COPY.packageCost.withinNoise}</td>`,
    )
  })
  it("shows a negative difference with a true minus sign", async () => {
    const e = getEntry(0, {
      measurements: {
        "end-to-end:baseline": { n20: getM(1, 20) },
        "end-to-end:with-package": { n20: getM(0.5, 20) },
      },
    })
    const { html } = await getPage([e])
    expect(html).toContain("<td>−0.500 ms</td><td>−50.0%</td>")
  })
  it("uses the latest run that has both groups, and names it", async () => {
    const older = getEntry(0)
    const newer = getEntry(1, {
      measurements: { "fn:parse": { n20: getM(1, 20), n40: getM(2, 40) } },
    })
    const { html } = await getPage([older, newer])
    expect(html).toContain("<td>20</td><td>0.500 ms</td>")
    expect(html).toContain("2026-01-01")
  })
  it("is absent when the suite has no baseline and with-package groups", async () => {
    const { html } = await getPage([
      getEntry(0, { measurements: { "fn:parse": { n20: getM(1, 20), n40: getM(2, 40) } } }),
    ])
    expect(html).not.toContain(escapeHtml(COPY.packageCost.heading))
  })
})

describe("what the package adds, in more than one category", () => {
  it("gives each category's heading its own id, so the page has no duplicate ids", async () => {
    const write = (name: string) => {
      const file = path.join(dir, name)
      writeFileSync(file, JSON.stringify({ historySchemaVersion: 2, entries: [getEntry(0)] }))
      return file
    }
    const model = await buildPageModel({
      histories: [`Runtime|${write("a.json")}`, `Build-time|${write("b.json")}`],
      maxEntries: 50,
    })
    const html = renderHtml({ ...model, generatedAt: "2026-03-01T00:00:00.000Z" })
    expect(html).toContain('<section class="package-cost" aria-labelledby="cost0"><h3 id="cost0">')
    expect(html).toContain('<section class="package-cost" aria-labelledby="cost1"><h3 id="cost1">')
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([])
  })
})

describe("what the package adds: edge cases", () => {
  const getBoth = (baseline: unknown, withPackage: unknown, over: Record<string, unknown> = {}) =>
    getEntry(0, {
      measurements: { "end-to-end:baseline": baseline, "end-to-end:with-package": withPackage },
      ...over,
    })
  it("takes the latest run that has both groups, not one that has only one of them", async () => {
    const both0 = getEntry(0)
    const onlyBaseline = getEntry(1, {
      measurements: { "end-to-end:baseline": { n20: getM(9, 20) } },
    })
    const onlyPackage = getEntry(2, {
      measurements: { "end-to-end:with-package": { n20: getM(9, 20) } },
    })
    const { html } = await getPage([both0, onlyBaseline, onlyPackage], "partial.json")
    expect(html).toContain("<td>20</td><td>0.500 ms</td><td>0.750 ms</td>")
    expect(html).toContain("2026-01-01")
  })
  it("gives a difference of nothing a plus sign, not a minus", async () => {
    const { html } = await getPage(
      [getBoth({ n20: getM(1, 20) }, { n20: getM(1, 20) })],
      "zero.json",
    )
    expect(html).toContain("<td>+0.00 µs</td><td>+0.0%</td>")
  })
  it("shows a dash where a row has no input size, and keeps the tiers in the order given", async () => {
    const { html } = await getPage(
      [
        getBoth(
          { n80: { medianMs: 1 }, n20: getM(1, 20) },
          { n80: { medianMs: 2 }, n20: getM(2, 20) },
        ),
      ],
      "nosize.json",
    )
    expect(html).toContain("<td>–</td><td>1.00 ms</td><td>2.00 ms</td>")
    expect(html.indexOf("<td>20</td><td>1.00 ms</td>")).toBeLessThan(
      html.indexOf("<td>–</td><td>1.00 ms</td>"),
    )
  })
  it("takes the size from the baseline when the with-package measurement did not record one", async () => {
    const { html } = await getPage(
      [getBoth({ n20: getM(1, 20) }, { n20: { medianMs: 2 } })],
      "base-size.json",
    )
    expect(html).toContain("<td>20</td><td>1.00 ms</td><td>2.00 ms</td>")
  })
  it("names the commit of the run it shows, and says nothing of a commit when there is none", async () => {
    const withCommit = await getPage([getEntry(0)], "commit.json")
    expect(withCommit.html).toContain("2026-01-01, commit c0ffee0</caption>")
    const noCommit = await getPage([getEntry(0, { gitCommit: undefined })], "nocommit.json")
    expect(noCommit.html).toContain("Latest run measuring both: 2026-01-01</caption>")
  })
  it("leaves no trace of the table, not even whitespace or text, when it is absent", async () => {
    const { html } = await getPage(
      [getEntry(0, { measurements: { "fn:parse": { n20: getM(1, 20), n40: getM(2, 40) } } })],
      "absent.json",
    )
    expect(html).toContain("Each chart's data is available as a table beneath it.</p><ul")
  })
})

describe("the group definition", () => {
  it("is given for a group the suite kit makes and left out for any other", async () => {
    const e = getEntry(0, {
      measurements: {
        "fn:parse": { n20: getM(1, 20), n40: getM(2, 40) },
        "custom-group": { n20: getM(1, 20), n40: getM(2, 40) },
      },
    })
    const { html } = await getPage([e], "kinds.json")
    expect(html).toContain(
      `<h3>fn:parse</h3><p class="kind">${escapeHtml(COPY.groups["function"]!)}</p>`,
    )
    expect(html).toContain('<h3>custom-group</h3><p class="class-badge')
  })
})

describe("the median's noise", () => {
  it("is left out when the median is zero, rather than dividing by it", async () => {
    const e = getEntry(0, {
      measurements: { "fn:parse": { n20: getM(0, 20, { stdDevMs: 1 }), n40: getM(2, 40) } },
    })
    const { html } = await getPage([e], "zero-median.json")
    expect(html).toContain("<td>0.00 µs</td>")
    expect(html).not.toMatch(/Infinity|NaN/)
  })
})

describe("provenance", () => {
  it("mentions the processor not being recorded only when no run recorded one", async () => {
    const some = await getPage([getEntry(0, { cpuModel: undefined }), getEntry(1)], "some-cpu.json")
    expect(some.html).not.toContain("the processor was not recorded")
    const none = await getPage(
      [getEntry(0, { cpuModel: undefined }), getEntry(1, { cpuModel: undefined })],
      "no-cpu.json",
    )
    expect(none.html).toContain("the processor was not recorded")
  })
  it("says how many runs came from how many commits, and where they were measured", async () => {
    const { html } = await getPage([getEntry(0), getEntry(1), getEntry(2)])
    expect(html).toContain(
      "3 runs from 3 commits. Each run is one measurement of one commit, not a repeat. Measured on GitHub Actions, EPYC 7763 (3 runs).",
    )
  })
  it("carries the runner and processor on every run in the model", async () => {
    const { model } = await getPage([getEntry(0)])
    expect(model.categories[0]!.runs[0]).toMatchObject({
      runner: "GitHub Actions",
      cpuModel: "EPYC 7763",
    })
    const { model: bare } = await getPage(
      [getEntry(0, { runner: undefined, cpuModel: undefined })],
      "bare.json",
    )
    expect(bare.categories[0]!.runs[0]).toMatchObject({ runner: null, cpuModel: null })
  })
})

describe("noise in the data tables", () => {
  it("shows each median with its relative standard deviation when the run kept one", async () => {
    const { html } = await getPage([getEntry(0)])
    expect(html).toContain("1.00 ms ±10%")
    expect(html).toContain("2.00 ms ±20%")
  })
  it("shows the median alone when no spread was kept", async () => {
    const { html } = await getPage([getEntry(0)])
    expect(html).toContain("<td>0.500 ms</td>")
    expect(html).not.toContain("0.500 ms ±")
  })
})
