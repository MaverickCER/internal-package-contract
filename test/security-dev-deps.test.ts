import { spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DEV_ADVISORIES_PATH,
  findAuditCauses,
  listDevOnlyFindings,
  judgeDevAdvisories,
  readDetected,
  createSecurityDevDepsCheck,
} from "../checks/security-dev-deps.js"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const audit = (vulns: Record<string, { severity: string; range: string }>) => ({
  vulnerabilities: vulns,
})
const getEnvelope = (all: object, production: object) =>
  makeJsonResult({ ok: true, all, production })
let today = new Date("2027-01-10T12:00:00Z")
const getPolicy = (result: ReturnType<typeof makeJsonResult>) =>
  createSecurityDevDepsCheck({ getNow: () => today }).policy(makeContext(result)) as ReturnType<
    typeof Object
  >

describe("listDevOnlyFindings()", () => {
  it("keeps what is in the whole tree and not in the production tree, most severe first", () => {
    const all = audit({
      lodash: { severity: "high", range: "<4.17.21" },
      vitest: { severity: "moderate", range: "3.0.0 - 3.2.7" },
      shipped: { severity: "critical", range: "<1" },
      zed: { severity: "moderate", range: "<2" },
      mystery: { severity: "weird", range: "<3" },
    })
    const production = audit({ shipped: { severity: "critical", range: "<1" } })
    expect(listDevOnlyFindings(all, production).map((f) => `${f.name}:${f.severity}`)).toEqual([
      "lodash:high",
      "vitest:moderate",
      "zed:moderate",
      "mystery:weird",
    ])
  })

  it("tolerates reports with no vulnerabilities and entries with missing fields", () => {
    expect(listDevOnlyFindings({}, {})).toEqual([])
    expect(listDevOnlyFindings({ vulnerabilities: { x: {} } }, {})).toEqual([
      { name: "x", severity: "unknown", range: "unknown" },
    ])
  })
})

describe("createSecurityDevDepsCheck() policy", () => {
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-dev-deps-"))
    vi.spyOn(process, "cwd").mockReturnValue(cwd)
    today = new Date("2027-01-10T12:00:00Z")
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(cwd, { recursive: true, force: true })
  })
  const getKept = () => JSON.parse(readFileSync(path.join(cwd, DEV_ADVISORIES_PATH), "utf8"))

  it("runs the bundled script that audits both trees", () => {
    const run = createSecurityDevDepsCheck().run as readonly string[]
    expect(run[0]).toBe("node")
    expect(path.basename(run[1] as string)).toBe("audit-dev-deps.mjs")
  })

  it("passes when nothing is reachable only through development dependencies", async () => {
    const result = await getPolicy(getEnvelope(audit({}), audit({})))
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toContain(
      "no advisory is reachable only through development dependencies",
    )
  })

  it("passes a new lower-severity advisory, lists it with its due day, and records the day it was seen", async () => {
    const result = await getPolicy(
      getEnvelope(audit({ vitest: { severity: "moderate", range: "3.0.0 - 3.2.7" } }), audit({})),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale: [
        `Dev dependency audit: 1 development-only advisory(ies), each inside its remediation time frame in SECURITY.md: ${DEV_ADVISORIES_PATH} was updated; commit it, so the days hold in CI.`,
        "- vitest [moderate] (CWE-1395) 3.0.0 - 3.2.7: first seen 2027-01-10, due by 2027-02-09",
      ].join("\n"),
    })
    expect(getKept()).toEqual({
      advisories: [
        { package: "vitest", severity: "moderate", range: "3.0.0 - 3.2.7", detected: "2027-01-10" },
      ],
    })
  })

  it("counts from the kept day, passing through the due day and failing after it, never warning", async () => {
    const found = getEnvelope(audit({ lodash: { severity: "high", range: "<4.17.21" } }), audit({}))
    await getPolicy(found)
    today = new Date("2027-01-24T23:00:00Z")
    const onDueDay = await getPolicy(found)
    expect(onDueDay.outcome).toBe("pass")
    expect(onDueDay.rationale).not.toContain("was updated")
    today = new Date("2027-01-25T00:00:00Z")
    expect(await getPolicy(found)).toEqual({
      outcome: "fail",
      rationale: [
        "Dev dependency audit: 1 development-only advisory(ies) past the remediation time frame in SECURITY.md; update the dependency or pin a fixed version with an `overrides` entry:",
        "- lodash [high] (CWE-1395) <4.17.21: first seen 2027-01-10, due by 2027-01-24",
      ].join("\n"),
    })
  })

  it("leaves a file laid out by hand as it is when it already holds this run's findings", async () => {
    const text = JSON.stringify({
      advisories: [{ package: "a", severity: "low", range: "<1", detected: "2027-01-09" }],
    })
    mkdirSync(path.join(cwd, ".repo-contract"), { recursive: true })
    writeFileSync(path.join(cwd, DEV_ADVISORIES_PATH), text)
    await getPolicy(getEnvelope(audit({ a: { severity: "low", range: "<1" } }), audit({})))
    expect(readFileSync(path.join(cwd, DEV_ADVISORIES_PATH), "utf8")).toBe(text)
  })

  it("dates a finding with the real clock unless given one", async () => {
    const before = new Date().toISOString().slice(0, 10)
    const found = getEnvelope(audit({ a: { severity: "low", range: "<1" } }), audit({}))
    await createSecurityDevDepsCheck().policy(makeContext(found))
    expect([before, new Date().toISOString().slice(0, 10)]).toContain(
      getKept().advisories[0].detected,
    )
  })

  it("says the file changed after the overdue advisories too", async () => {
    mkdirSync(path.join(cwd, ".repo-contract"), { recursive: true })
    writeFileSync(
      path.join(cwd, DEV_ADVISORIES_PATH),
      JSON.stringify({
        advisories: [{ package: "a", severity: "high", range: "<1", detected: "2026-01-01" }],
      }),
    )
    const result = await getPolicy(
      getEnvelope(audit({ a: { severity: "high", range: "<2" } }), audit({})),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale.split("\n").slice(2)).toEqual([
      `${DEV_ADVISORIES_PATH} was updated; commit it, so the days hold in CI.`,
    ])
  })

  it("drops a resolved advisory from the file, and deletes the file when none is left", async () => {
    await getPolicy(
      getEnvelope(
        audit({ a: { severity: "low", range: "<1" }, b: { severity: "low", range: "<2" } }),
        audit({}),
      ),
    )
    await getPolicy(getEnvelope(audit({ b: { severity: "low", range: "<2" } }), audit({})))
    expect(getKept().advisories.map((x: { package: string }) => x.package)).toEqual(["b"])
    const none = await getPolicy(getEnvelope(audit({}), audit({})))
    expect(none.rationale).toContain("was updated; commit it")
    expect(existsSync(path.join(cwd, DEV_ADVISORIES_PATH))).toBe(false)
  })

  it("fails on a first-seen file it cannot read, saying to delete it", async () => {
    mkdirSync(path.join(cwd, ".repo-contract"), { recursive: true })
    writeFileSync(path.join(cwd, DEV_ADVISORIES_PATH), "{")
    expect(
      await getPolicy(getEnvelope(audit({ a: { severity: "low", range: "<1" } }), audit({}))),
    ).toEqual({
      outcome: "fail",
      rationale: `Dev dependency audit: ${DEV_ADVISORIES_PATH} is not JSON. Delete it; the next run writes it again. Run the check again after that.`,
    })
  })

  it("lists every advisory, however many there are", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 17 }, (_, i) => [
        `p${String(i).padStart(2, "0")}`,
        { severity: "low", range: "<1" },
      ]),
    )
    const result = await getPolicy(getEnvelope(audit(many), audit({})))
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toContain("- p14 [low] (CWE-1395) <1")
    expect(result.rationale).toContain("- p16 [low] (CWE-1395) <1")
    expect(result.rationale).not.toContain("more.")
  })

  it("FAILS for a critical advisory in development tooling, naming it and the rest", async () => {
    const result = await getPolicy(
      getEnvelope(
        audit({
          axios: { severity: "critical", range: "<1.6" },
          lodash: { severity: "high", range: "<4.17.21" },
          vitest: { severity: "low", range: "<3" },
        }),
        audit({}),
      ),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("1 critical advisory(ies)")
    expect(result.rationale).toContain("- axios [critical] (CWE-1395) <1.6")
    expect(result.rationale).not.toContain("- lodash")
    expect(result.rationale).toContain("Plus 2 lower-severity advisory(ies).")
  })

  it("does not mention lower-severity ones when every finding blocks", async () => {
    const result = await getPolicy(
      getEnvelope(audit({ axios: { severity: "critical", range: "<2" } }), audit({})),
    )
    expect(result.rationale).not.toContain("Plus")
  })

  it("fails when the audit itself could not run, or its output is not the expected envelope", async () => {
    expect(
      (await getPolicy(makeJsonResult({ ok: false, error: "ENOTFOUND registry" }))).rationale,
    ).toBe(
      "Dev dependency audit: ENOTFOUND registry Run `npm audit` by hand and fix what it prints.",
    )
    expect((await getPolicy(makeResult({ status: "timed_out" }))).outcome).toBe("fail")
    expect(
      (await getPolicy(makeResult({ output: { format: "json", success: false, error: "bad" } })))
        .outcome,
    ).toBe("fail")
  })
})

describe("findAuditCauses()", () => {
  const getCauses = (vulnerability: object) =>
    findAuditCauses({ vulnerabilities: { a: vulnerability } }, "a")

  it("names nothing for a package npm audit does not list", () => {
    expect(findAuditCauses({}, "a")).toEqual({ via: [], nodes: [] })
    expect(findAuditCauses({ vulnerabilities: {} }, "a")).toEqual({ via: [], nodes: [] })
    expect(getCauses({})).toEqual({ via: [], nodes: [] })
  })

  it("names an advisory by its id, an inherited package by name and anything else as written", () => {
    expect(
      getCauses({
        via: ["zed", "zed", { url: "https://github.com/advisories/GHSA-1" }, { url: 5 }, null],
        nodes: ["node_modules/b", 7, "node_modules/a", "node_modules/b"],
      }),
    ).toEqual({
      via: ["GHSA-1", "null", "zed", '{"url":5}'],
      nodes: ["node_modules/a", "node_modules/b"],
    })
  })
})

describe("readDetected() and an entry that is not well formed", () => {
  const GOOD = { package: "a", severity: "low", range: "<1", detected: "2027-01-01" }
  const REVIEW = { via: ["GHSA-1"], nodes: ["node_modules/a"], reason: "r", recheck: "c" }
  const getRead = (...advisories: unknown[]) =>
    readDetected(JSON.stringify({ advisories }), "2027-01-10")

  it("accepts a well-formed entry, with and without a review", () => {
    expect(getRead(GOOD, { ...GOOD, reviewed: REVIEW }).ok).toBe(true)
  })

  it.each([
    ["null", null],
    ["a number", 5],
    ["a package that is not text", { ...GOOD, package: 5 }],
    ["a severity that is not text", { ...GOOD, severity: null }],
    ["a range that is not text", { ...GOOD, range: 1 }],
    ["a day that is not text", { ...GOOD, detected: 20270101 }],
  ])("refuses %s beside a good entry", (_, entry) => {
    expect(getRead(GOOD, entry)).toMatchObject({
      ok: false,
      error: expect.stringContaining("must be { "),
    })
  })

  it.each([
    ["null", null],
    ["text", "yes"],
    ["a list", [REVIEW]],
    ["an advisory that is not text", { ...REVIEW, via: ["GHSA-1", 5] }],
    ["an empty advisory", { ...REVIEW, via: ["GHSA-1", ""] }],
    ["a copy that is not text", { ...REVIEW, nodes: [5] }],
    ["a reason that is not text", { ...REVIEW, reason: 5 }],
    ["an empty reason", { ...REVIEW, reason: "" }],
    ["a recheck that is not text", { ...REVIEW, recheck: 5 }],
    ["an empty recheck", { ...REVIEW, recheck: "" }],
  ])("refuses a review that is or has %s", (_, reviewed) => {
    expect(getRead({ ...GOOD, reviewed })).toMatchObject({
      ok: false,
      error: expect.stringContaining('a\'s "reviewed" must be'),
    })
  })
})

describe("judgeDevAdvisories() and a package kept more than once", () => {
  const FINDING = { name: "a", severity: "low", range: "<1" }
  const getEntry = (detected: string) => ({ package: "a", severity: "low", range: "<1", detected })
  const REVIEW = { via: ["GHSA-1"], nodes: ["node_modules/a"], reason: "r", recheck: "c" }

  it("counts from its earliest day and keeps its first review, whatever the order", () => {
    const early = getEntry("2027-01-02")
    const late = { ...getEntry("2027-01-05"), reviewed: REVIEW }
    const other = { ...getEntry("2026-12-01"), package: "b" }
    for (const kept of [
      [other, early, late],
      [late, early, other],
    ])
      expect(judgeDevAdvisories([FINDING], kept, "2027-01-10")[0]).toMatchObject({
        detected: "2027-01-02",
        reviewed: REVIEW,
      })
  })

  it("dates a new package today, with no review field", () => {
    const [judged] = judgeDevAdvisories([FINDING], [], "2027-01-10")
    expect(judged?.detected).toBe("2027-01-10")
    expect(Object.keys(judged ?? {})).not.toContain("reviewed")
  })
})

describe("scripts/audit-dev-deps.mjs", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-dev-audit-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const script = path.resolve(__dirname, "../scripts/audit-dev-deps.mjs")

  function run(npmBody: string | undefined) {
    const bin = path.join(dir, "bin")
    mkdirSync(bin)
    if (npmBody !== undefined) {
      const file = path.join(bin, "npm")
      writeFileSync(file, npmBody)
      chmodSync(file, 0o755)
    }
    const nodeOnly = path.join(dir, "node-only")
    mkdirSync(nodeOnly)
    return spawnSync(process.execPath, [script], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}` },
    })
  }

  it.skipIf(process.platform === "win32")(
    "audits the whole tree and the production tree and prints both",
    () => {
      const out = run(`#!/usr/bin/env node
const omit = process.argv.includes("--omit=dev")
process.stdout.write(JSON.stringify({ auditReportVersion: 2, vulnerabilities: omit ? {} : { a: { severity: "low" } } }))
process.exit(1)
`)
      expect(out.status).toBe(0)
      expect(JSON.parse(out.stdout)).toEqual({
        ok: true,
        all: { auditReportVersion: 2, vulnerabilities: { a: { severity: "low" } } },
        production: { auditReportVersion: 2, vulnerabilities: {} },
      })
    },
  )

  it.skipIf(process.platform === "win32")(
    "reports an audit that could not reach the registry, so the check fails",
    async () => {
      const out = run(`#!/usr/bin/env node
process.stdout.write(JSON.stringify({ message: "request failed, reason: connect ECONNREFUSED", error: { summary: "", detail: "" } }))
process.exit(1)
`)
      const result = await createSecurityDevDepsCheck().policy(
        makeContext(makeJsonResult(JSON.parse(out.stdout))),
      )
      expect(result.outcome).toBe("fail")
      expect(result.rationale).toContain(
        "could not check the dependencies: request failed, reason: connect ECONNREFUSED. Nothing was checked",
      )
    },
  )

  it.skipIf(process.platform === "win32")(
    "reports output that is not JSON as an error, not a crash",
    () => {
      const out = run(`#!/usr/bin/env node
process.stdout.write("npm ERR! something")
`)
      expect(out.status).toBe(0)
      expect(JSON.parse(out.stdout)).toMatchObject({ ok: false })
      expect(JSON.parse(out.stdout).error).toContain("did not print JSON")
    },
  )
})

describe("createSecurityDevDepsCheck() and a reviewed advisory", () => {
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-dev-deps-reviewed-"))
    vi.spyOn(process, "cwd").mockReturnValue(cwd)
    today = new Date("2027-01-10T12:00:00Z")
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(cwd, { recursive: true, force: true })
  })
  const getFile = () => path.join(cwd, DEV_ADVISORIES_PATH)
  const keep = (value: unknown) => {
    mkdirSync(path.dirname(getFile()), { recursive: true })
    writeFileSync(getFile(), `${JSON.stringify(value, null, 2)}\n`)
  }
  const G1 = "https://github.com/advisories/GHSA-g3hv-75wg-m249"
  const G2 = "https://github.com/advisories/GHSA-c859-jr93-m5j4"
  const NODE = "node_modules/typedoc/node_modules/minimatch"
  /** npm audit's entry for minimatch: its advisories, by URL, and where each copy sits. */
  const getMinimatch = (urls: string[], nodes: string[]) => ({
    vulnerabilities: {
      minimatch: {
        severity: "moderate",
        range: "7.0.0 - 11.0.7",
        via: urls.map((url) => ({ url, severity: "moderate", name: "minimatch" })),
        nodes,
      },
      typedoc: {
        severity: "moderate",
        range: "0.23.26 - 0.28.20",
        via: ["minimatch"],
        nodes: ["node_modules/typedoc"],
      },
    },
  })
  const reviewed = {
    via: ["GHSA-c859-jr93-m5j4", "GHSA-g3hv-75wg-m249"],
    nodes: [NODE],
    reason: "TypeDoc's own globs.",
    recheck: "A stable TypeDoc that accepts minimatch 11.0.8.",
  }
  const getKeptWithReview = () =>
    keep({
      advisories: [
        {
          package: "minimatch",
          severity: "moderate",
          range: "7.0.0 - 11.0.7",
          detected: "2027-01-01",
          reviewed,
        },
        {
          package: "typedoc",
          severity: "moderate",
          range: "0.23.26 - 0.28.20",
          detected: "2027-01-01",
        },
      ],
    })

  it("passes a reviewed advisory whose ids and copies are the ones reviewed, says so, and keeps the review", async () => {
    getKeptWithReview()
    const before = readFileSync(getFile(), "utf8")
    const result = await getPolicy(getEnvelope(getMinimatch([G1, G2], [NODE]), audit({})))
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toContain(
      "- minimatch [moderate] (CWE-1395) 7.0.0 - 11.0.7: first seen 2027-01-01, due by 2027-01-31; reviewed: TypeDoc's own globs.",
    )
    expect(readFileSync(getFile(), "utf8")).toBe(before)
  })

  it("keeps the review when the file is rewritten for another package", async () => {
    getKeptWithReview()
    const all = getMinimatch([G1, G2], [NODE])
    const withNew = {
      vulnerabilities: {
        ...all.vulnerabilities,
        vitest: { severity: "low", range: "<1", via: [], nodes: [] },
      },
    }
    await getPolicy(getEnvelope(withNew, audit({})))
    const written = JSON.parse(readFileSync(getFile(), "utf8")) as {
      advisories: { package: string; reviewed?: unknown }[]
    }
    expect(written.advisories.map((entry) => entry.package)).toEqual([
      "minimatch",
      "typedoc",
      "vitest",
    ])
    expect(written.advisories.find((entry) => entry.package === "minimatch")?.reviewed).toEqual(
      reviewed,
    )
    expect(written.advisories.find((entry) => entry.package === "vitest")?.reviewed).toBeUndefined()
  })

  it("FAILS when the package has an advisory the review does not name, naming it and what to do", async () => {
    getKeptWithReview()
    const result = await getPolicy(
      getEnvelope(
        getMinimatch([G1, G2, "https://github.com/advisories/GHSA-xxxx-yyyy-zzzz"], [NODE]),
        audit({}),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        `Dev dependency audit: 1 reviewed advisory(ies) in ${DEV_ADVISORIES_PATH} differ from what npm audit reports; read the new advisories or copies, then update \`reviewed\` or remove it:`,
        "- minimatch: advisories GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249, GHSA-xxxx-yyyy-zzzz (reviewed GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249); copies node_modules/typedoc/node_modules/minimatch (reviewed node_modules/typedoc/node_modules/minimatch)",
      ].join("\n"),
    })
  })

  it("compares the ids and copies whatever order the review lists them in", async () => {
    const NODE_B = "node_modules/a/node_modules/minimatch"
    const entry = {
      package: "minimatch",
      severity: "moderate",
      range: "7.0.0 - 11.0.7",
      detected: "2027-01-01",
      reviewed: { ...reviewed, via: [...reviewed.via].reverse(), nodes: [NODE, NODE_B] },
    }
    keep({ advisories: [entry] })
    const same = await getPolicy(getEnvelope(getMinimatch([G1, G2], [NODE, NODE_B]), audit({})))
    expect(same.outcome).toBe("pass")
    keep({ advisories: [entry] })
    const moved = await getPolicy(getEnvelope(getMinimatch([G1], [NODE]), audit({})))
    expect(moved.rationale.split("\n").slice(1)).toEqual([
      `- minimatch: advisories GHSA-g3hv-75wg-m249 (reviewed GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249); copies ${NODE} (reviewed ${NODE_B}, ${NODE})`,
      `${DEV_ADVISORIES_PATH} was updated; commit it, so the days hold in CI.`,
    ])
  })

  it("FAILS when the package has a copy the review does not name", async () => {
    getKeptWithReview()
    const result = await getPolicy(
      getEnvelope(
        getMinimatch([G1, G2], [NODE, "node_modules/eslint/node_modules/minimatch"]),
        audit({}),
      ),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "copies node_modules/eslint/node_modules/minimatch, node_modules/typedoc/node_modules/minimatch (reviewed node_modules/typedoc/node_modules/minimatch)",
    )
  })

  it("FAILS a reviewed advisory past its frame like any other: a review never extends it", async () => {
    getKeptWithReview()
    today = new Date("2027-02-01T12:00:00Z")
    const result = await getPolicy(getEnvelope(getMinimatch([G1, G2], [NODE]), audit({})))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("past the remediation time frame")
    expect(result.rationale).toContain("minimatch [moderate]")
  })

  it("counts the frame from the first-seen day whatever the review says: a new recheck or reason moves nothing", async () => {
    keep({
      advisories: [
        {
          package: "minimatch",
          severity: "moderate",
          range: "7.0.0 - 11.0.7",
          detected: "2027-01-01",
          reviewed: {
            ...reviewed,
            recheck: "Again on 2099-01-01.",
            reason: "Reviewed again today.",
          },
        },
        {
          package: "typedoc",
          severity: "moderate",
          range: "0.23.26 - 0.28.20",
          detected: "2027-01-01",
        },
      ],
    })
    today = new Date("2027-01-31T12:00:00Z")
    expect((await getPolicy(getEnvelope(getMinimatch([G1, G2], [NODE]), audit({})))).outcome).toBe(
      "pass",
    )
    today = new Date("2027-02-01T12:00:00Z")
    const result = await getPolicy(getEnvelope(getMinimatch([G1, G2], [NODE]), audit({})))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "- minimatch [moderate] (CWE-1395) 7.0.0 - 11.0.7: first seen 2027-01-01, due by 2027-01-31",
    )
  })

  it("refuses a review of the wrong shape, saying what it must hold, and keeps the file", async () => {
    for (const bad of [
      { ...reviewed, reason: "" },
      { ...reviewed, via: [] },
      { ...reviewed, nodes: "x" },
      { ...reviewed, extra: 1 },
      { via: reviewed.via, nodes: reviewed.nodes, reason: reviewed.reason },
    ]) {
      keep({
        advisories: [
          {
            package: "minimatch",
            severity: "moderate",
            range: "<1",
            detected: "2027-01-01",
            reviewed: bad,
          },
        ],
      })
      const read = readDetected(readFileSync(getFile(), "utf8"), "2027-01-10")
      expect(read.ok, JSON.stringify(bad)).toBe(false)
      if (!read.ok)
        expect(read.error).toBe(
          `${DEV_ADVISORIES_PATH}: minimatch's "reviewed" must be { "via": [ids], "nodes": [paths], "reason", "recheck" }, each list non-empty and each text non-empty. Fix it by hand; deleting the file loses the review.`,
        )
    }
  })
})

describe("readDetected() and judgeDevAdvisories()", () => {
  it("refuses a file of the wrong shape, saying to delete it", () => {
    for (const text of [
      '{"advisories": {}}',
      '{"advisories": [{"package": "a"}]}',
      '{"advisories": [{"package": "a", "severity": "low", "range": "<1", "detected": "soon"}]}',
      '{"advisories": [{"package": "a", "severity": "low", "range": "<1", "detected": "2026-13-45"}]}',
      '{"advisories": [{"package": "a", "severity": "low", "range": "<1", "detected": "2026-02-30"}]}',
      "null",
    ]) {
      const read = readDetected(text, "2027-01-01")
      expect(read.ok, text).toBe(false)
      if (!read.ok) expect(read.error).toContain("Delete it; the next run writes it again")
    }
  })

  it("refuses a first-seen day after today, which would never come due", () => {
    const read = readDetected(
      '{"advisories": [{"package": "a", "severity": "low", "range": "<1", "detected": "2099-01-01"}]}',
      "2027-01-01",
    )
    expect(read).toEqual({
      ok: false,
      error:
        ".repo-contract/dev-advisories.json says a was first seen on 2099-01-01, after today (2027-01-01). Set it to the day the advisory was first seen, or delete the file; the next run writes it again with today.",
    })
  })

  it("accepts a first-seen day of today", () => {
    const text =
      '{"advisories": [{"package": "a", "severity": "low", "range": "<1", "detected": "2027-01-01"}]}'
    expect(readDetected(text, "2027-01-01").ok).toBe(true)
  })

  it("keeps a package's first day when its range or severity changes", () => {
    const kept = [
      { package: "a", severity: "moderate", range: "<4.17.21", detected: "2026-09-01" },
      { package: "a", severity: "low", range: "<4.17.0", detected: "2026-08-01" },
      { package: "b", severity: "low", range: "<2", detected: "2026-12-01" },
    ]
    expect(
      judgeDevAdvisories(
        [
          { name: "a", severity: "high", range: "<4.18.0" },
          { name: "c", severity: "low", range: "<3" },
        ],
        kept,
        "2027-01-01",
      ),
    ).toEqual([
      {
        package: "a",
        severity: "high",
        range: "<4.18.0",
        detected: "2026-08-01",
        due: "2026-08-15",
        overdue: true,
      },
      {
        package: "c",
        severity: "low",
        range: "<3",
        detected: "2027-01-01",
        due: expect.any(String),
        overdue: false,
      },
    ])
  })

  it("holds an unknown severity to the high frame", () => {
    expect(
      judgeDevAdvisories([{ name: "a", severity: "unknown", range: "*" }], [], "2027-01-01"),
    ).toEqual([
      {
        package: "a",
        severity: "unknown",
        range: "*",
        detected: "2027-01-01",
        due: "2027-01-15",
        overdue: false,
      },
    ])
  })
})
