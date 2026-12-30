import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import {
  DEFAULT_CI_JOBS_OPTIONS,
  NODE_RELEASE_SCHEDULE,
  auditCiJobs,
  auditNodeLines,
  readCiJobsOptions,
  listNodeLines,
  listNodeVersionsByJob,
  parseJobs,
} from "../runtime/ci-jobs.js"

const WORKFLOW = `name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  lint:
    if: true
    runs-on: ubuntu-latest
    steps:
      - run: npm run lint
  verify:
    strategy:
      matrix:
        node: [22, 24]
    runs-on: ubuntu-latest
    steps:
      - run: npm test
  verify-current:
    continue-on-error: true
    runs-on: ubuntu-latest
    steps:
      - run: npm test
  contract:
    needs: [verify, lint]
    if: always()
    runs-on: ubuntu-latest
    steps:
      - run: npm run contract
  cross-runtime:
    needs:
      - verify
      - "lint"
    runs-on: ubuntu-latest
    steps:
      - run: npm run cross-runtime
  badges:
    needs: [contract]
    runs-on: ubuntu-latest
    steps:
      - run: echo badges
  required:
    needs: [verify, contract, cross-runtime]
    if: always()
    runs-on: ubuntu-latest
    steps:
      - name: Every gate job succeeded
        env:
          NEEDS: \${{ toJSON(needs) }}
        run: node -e "process.exit(0)"
  deploy:
    needs: [required]
    runs-on: ubuntu-latest
    steps:
      - run: echo deploy
`

describe("parseJobs()", () => {
  it("reads every job id, its needs (inline or as a block list) and continue-on-error", () => {
    expect(parseJobs(WORKFLOW)).toEqual([
      { id: "lint", needs: [], continueOnError: false },
      { id: "verify", needs: [], continueOnError: false },
      { id: "verify-current", needs: [], continueOnError: true },
      { id: "contract", needs: ["verify", "lint"], continueOnError: false },
      { id: "cross-runtime", needs: ["verify", "lint"], continueOnError: false },
      { id: "badges", needs: ["contract"], continueOnError: false },
      { id: "required", needs: ["verify", "contract", "cross-runtime"], continueOnError: false },
      { id: "deploy", needs: ["required"], continueOnError: false },
    ])
  })

  it("reads a single needs value, a quoted one, and continue-on-error that is not plainly true", () => {
    const jobs = parseJobs(
      "jobs:\n  a:\n    needs: b\n    continue-on-error: ${{ false }}\n  b:\n    needs: 'a'\n",
    )
    expect(jobs).toEqual([
      { id: "a", needs: ["b"], continueOnError: false },
      { id: "b", needs: ["a"], continueOnError: false },
    ])
  })

  it("reads list items only under a block-list needs, never after an inline one or another key", () => {
    expect(
      parseJobs("jobs:\n  a:\n    needs: [b]\n      - c\n    steps:\n      - run: x\n"),
    ).toEqual([{ id: "a", needs: ["b"], continueOnError: false }])
  })

  it("tolerates trailing spaces after `jobs:` and after a block-list `needs:`", () => {
    expect(parseJobs("jobs:   \n  a:\n    needs:  \n      - b\n  b:\n    runs-on: x\n")).toEqual([
      { id: "a", needs: ["b"], continueOnError: false },
      { id: "b", needs: [], continueOnError: false },
    ])
  })

  it("ignores indented lines before any job, and job keys before any job id", () => {
    expect(parseJobs("  a:\n    runs-on: x\n")).toEqual([])
    expect(
      parseJobs("jobs:\n    needs: [x]\n      - y\n  a:\n      - stray\n    runs-on: x\n"),
    ).toEqual([{ id: "a", needs: [], continueOnError: false }])
  })

  it("stops reading needs items at the next job key, and ignores keys deeper than a job's own", () => {
    const jobs = parseJobs(
      "jobs:\n  a:\n    needs:\n      - b\n    runs-on: x\n      - not-a-need\n    steps:\n      - run: echo\n        needs: nope\n  b:\n    runs-on: x\n",
    )
    expect(jobs).toEqual([
      { id: "a", needs: ["b"], continueOnError: false },
      { id: "b", needs: [], continueOnError: false },
    ])
  })

  it("reads only the jobs section, however the top-level keys are ordered", () => {
    expect(parseJobs("jobs:\n  a:\n    runs-on: x\nenv:\n  b:\n    c: d\n")).toEqual([
      { id: "a", needs: [], continueOnError: false },
    ])
    expect(parseJobs("env:\n  a: 1\n")).toEqual([])
    expect(parseJobs("")).toEqual([])
  })
})

describe("auditCiJobs()", () => {
  it("passes a workflow whose required job waits for every gate job", () => {
    expect(auditCiJobs(WORKFLOW)).toEqual([])
  })

  it("names a gate job the required job does not wait for", () => {
    const workflow = WORKFLOW.replace(
      "needs: [verify, contract, cross-runtime]",
      "needs: [verify, contract]",
    )
    expect(auditCiJobs(workflow)).toEqual([
      "`cross-runtime` is not in `required.needs`, so its result does not block a merge",
    ])
  })

  it("names a need that is not a job, and an advisory job that does not say it may fail", () => {
    const workflow = WORKFLOW.replace(
      "needs: [verify, contract, cross-runtime]",
      "needs: [verify, contract, cross-runtime, gone]",
    ).replace("    continue-on-error: true\n", "")
    expect(auditCiJobs(workflow)).toEqual([
      "`required.needs` names `gone`, which is not a job",
      "`verify-current` is advisory but does not carry `continue-on-error: true`",
    ])
  })

  it("is quiet about an advisory job the workflow does not have", () => {
    expect(auditCiJobs("jobs:\n  a:\n    runs-on: x\n  required:\n    needs: [a]\n")).toEqual([])
  })

  it("reports a workflow it cannot read, or one with no aggregator, rather than passing it", () => {
    expect(auditCiJobs("on: push\n")).toEqual([
      "the workflow has no `jobs:` section this audit can read",
    ])
    expect(auditCiJobs("jobs:\n  a:\n    runs-on: x\n")).toEqual([
      "the workflow has no `required` job",
    ])
  })

  it("takes the aggregator, exempt and advisory lists from the options", () => {
    const options = { aggregator: "gate", exempt: ["lint"], advisory: ["canary"], nodeLines: false }
    const workflow =
      "jobs:\n  lint:\n    runs-on: x\n  canary:\n    continue-on-error: true\n    runs-on: x\n  build:\n    runs-on: x\n  gate:\n    needs: [build]\n    runs-on: x\n"
    expect(auditCiJobs(workflow, options)).toEqual([])
    expect(auditCiJobs(workflow.replace("needs: [build]", "needs: []"), options)).toEqual([
      "`build` is not in `gate.needs`, so its result does not block a merge",
    ])
  })
})

describe("readCiJobsOptions()", () => {
  it("is the fleet layout by default", () => {
    expect(readCiJobsOptions({})).toEqual(DEFAULT_CI_JOBS_OPTIONS)
    expect(readCiJobsOptions({ "internal-package-contract": {} })).toEqual(DEFAULT_CI_JOBS_OPTIONS)
    expect(DEFAULT_CI_JOBS_OPTIONS).toEqual({
      aggregator: "required",
      exempt: ["contract", "lint", "required", "badges", "deploy", "pages-content", "pr-title"],
      advisory: ["verify-current"],
      nodeLines: true,
    })
  })

  it("takes each list a package.json overrides, and keeps the defaults for the rest", () => {
    expect(
      readCiJobsOptions({
        "internal-package-contract": { ciJobs: { exempt: ["contract", "docs"] } },
      }),
    ).toEqual({
      aggregator: "required",
      exempt: ["contract", "docs"],
      advisory: ["verify-current"],
      nodeLines: true,
    })
    expect(
      readCiJobsOptions({
        "internal-package-contract": { ciJobs: { aggregator: "gate", advisory: [] } },
      }),
    ).toEqual({
      aggregator: "gate",
      exempt: DEFAULT_CI_JOBS_OPTIONS.exempt,
      advisory: [],
      nodeLines: true,
    })
  })
})

const NODE_WORKFLOW = `jobs:
  test:
    strategy:
      matrix:
        node: [22.x, "24.x"]
        os:
          - ubuntu-latest
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/setup-node@v6
        with:
          node-version: \${{ matrix.node }}
  floor:
    runs-on: ubuntu-latest
    steps:
      - with:
          node-version:
            - 26
            - v20.1.0
  verify-current:
    continue-on-error: true
    steps:
      - with:
          node-version: 27.x
  flaky:
    continue-on-error: true
    steps:
      - with:
          node-version: lts/*
  required:
    needs: [test, floor]
`

describe("listNodeLines()", () => {
  it("sorts the lines on the record's day: 22, 24 and 26 in LTS support, no Current line", () => {
    expect(listNodeLines()).toEqual({ lts: [22, 24, 26], current: [] })
    expect(listNodeLines("2026-12-23")).toEqual(listNodeLines())
  })

  it("moves a line through its phases on the days the schedule names", () => {
    expect(listNodeLines("2026-05-05")).toEqual({ lts: [22, 24], current: [26] })
    expect(listNodeLines("2026-03-31")).toEqual({ lts: [22, 24], current: [25] })
    expect(listNodeLines("2026-04-01")).toEqual({ lts: [22, 24], current: [] })
    expect(listNodeLines("2026-05-04")).toEqual({ lts: [22, 24], current: [] })
    expect(listNodeLines("2026-06-02")).toEqual({ lts: [22, 24], current: [26] })
    expect(listNodeLines("2026-10-28")).toEqual({ lts: [22, 24, 26], current: [] })
    expect(listNodeLines("2027-04-22")).toEqual({ lts: [22, 24, 26], current: [27] })
    expect(listNodeLines("2027-04-30")).toEqual({ lts: [22, 24, 26], current: [27] })
    expect(listNodeLines("2027-05-01")).toEqual({ lts: [24, 26], current: [27] })
  })

  it("reads a schedule it is given", () => {
    expect(
      listNodeLines("2030-01-01", [{ major: 30, start: "2029-01-01", end: "2031-01-01" }]),
    ).toEqual({ lts: [], current: [30] })
  })

  it("records where the schedule came from and when it was read", () => {
    expect(NODE_RELEASE_SCHEDULE.source).toBe(
      "https://raw.githubusercontent.com/nodejs/Release/main/schedule.json",
    )
    expect(NODE_RELEASE_SCHEDULE.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
    expect(NODE_RELEASE_SCHEDULE.sha256).toMatch(/^[0-9a-f]{64}$/u)
  })
})

describe("listNodeVersionsByJob()", () => {
  it("reads literal versions, block lists and matrix references, as major versions", () => {
    expect(listNodeVersionsByJob(NODE_WORKFLOW)).toEqual([
      { id: "test", majors: [22, 24] },
      { id: "floor", majors: [20, 26] },
      { id: "verify-current", majors: [27] },
      { id: "flaky", majors: [] },
      { id: "required", majors: [] },
    ])
  })

  it("reads nothing outside the jobs section, and a reference to a matrix key the job lacks as no version", () => {
    const workflow = `env:
  node-version: 18
jobs:
  test:
    steps:
      - with:
          node-version: \${{ matrix.missing }}
`
    expect(listNodeVersionsByJob(workflow)).toEqual([{ id: "test", majors: [] }])
  })

  it("stops reading a matrix at the first key outside it", () => {
    const workflow = `jobs:
  test:
    strategy:
      matrix:
        node: [24]
    env:
      node: 99
    steps:
      - with:
          node-version: \${{ matrix.node }}
`
    expect(listNodeVersionsByJob(workflow)).toEqual([{ id: "test", majors: [24] }])
  })
})

describe("listNodeVersionsByJob(), case by case", () => {
  const list = (...lines: string[]) => listNodeVersionsByJob(lines.join("\n"))

  it("reads jobs only under a top-level `jobs:`, wherever it stands", () => {
    expect(
      list(
        "  early:",
        "    node-version: 18",
        "on:",
        "  push:",
        "    node-version: 18",
        "jobs:  ",
        "  test:  ",
        "    node-version: 24",
        "",
        "  last:",
        "    node-version: 22",
        "env:",
        "  later:",
        "    node-version: 18",
      ),
    ).toEqual([
      { id: "test", majors: [24] },
      { id: "last", majors: [22] },
    ])
    expect(list("name: jobs", "on: push")).toEqual([])
  })

  it("starts a job at a two-space key with no value, and nowhere else", () => {
    expect(
      list(
        "jobs:",
        "  a_1-b:",
        "    node-version: 22",
        "  note: text",
        "   deep:",
        "    node-version: 24",
        "  1st:",
        "    node-version: 26",
      ),
    ).toEqual([{ id: "a_1-b", majors: [22, 24, 26] }])
  })

  it("reads each form a version is written in, each major once and in order", () => {
    for (const [value, majors] of [
      ["24", [24]],
      ["  '22.12.0'  ", [22]],
      ['"v20"', [20]],
      ["[ 26 , 9.x, 26.1 ]", [9, 26]],
      ["lts/22", []],
      ["", []],
    ] as const)
      expect(list("jobs:", "  a:", `    node-version:${value}`), value).toEqual([
        { id: "a", majors },
      ])
  })

  it("reads a block list up to the first line that is no item of it", () => {
    expect(
      list(
        "jobs:",
        "  a:",
        "    node-version:",
        "      -  22  ",
        "      - '24'",
        "    other:",
        "      - 26",
      ),
    ).toEqual([{ id: "a", majors: [22, 24] }])
  })

  it("takes a matrix key from inside the matrix only", () => {
    const steps = ["    steps:", "      - with:", "          node-version: ${{ matrix.node }}"]
    expect(
      list(
        "jobs:",
        "  a:",
        "    before:",
        "      node: 18",
        "    strategy:",
        "      matrix:",
        "        node:",
        "          - 22",
        "        os: [24]",
        "      node: 19",
        "    after:",
        "        node: 20",
        ...steps,
      ),
    ).toEqual([{ id: "a", majors: [22] }])
    expect(list("jobs:", "  a:", "    env:", "      node: 18", ...steps)).toEqual([
      { id: "a", majors: [] },
    ])
  })
})

describe("auditNodeLines()", () => {
  it("refuses the positional call form and names the options object", () => {
    // @ts-expect-error -- the call form before 0.22.0, as a JavaScript caller still writes it
    const call = () => auditNodeLines(NODE_WORKFLOW, { engines: { node: ">=22" } })
    expect(call).toThrow(TypeError)
    expect(call).toThrow(
      /^auditNodeLines takes one options object: auditNodeLines\(\{ workflow, manifest, options, on \}\)\.$/u,
    )
  })

  it("refuses null, a list and a plain value the same way", () => {
    for (const input of [null, [], "jobs:"])
      // @ts-expect-error: what a JavaScript caller can still pass
      expect(() => auditNodeLines(input)).toThrow(/^auditNodeLines takes one options object: /u)
  })

  it("reads the floor from the first number of the engines range, and none as every line", () => {
    const workflow = "jobs:\n  test:\n"
    const count = (manifest: unknown) => auditNodeLines({ workflow, manifest }).length
    for (const node of [">=26.1 <30", "^26", "26"]) expect(count({ engines: { node } })).toBe(1)
    for (const manifest of [undefined, {}, { engines: {} }, { engines: { node: "*" } }])
      expect(count(manifest)).toBe(3)
  })

  it("counts neither an advisory job nor one that may fail, when it is only one of the two", () => {
    const options = { ...DEFAULT_CI_JOBS_OPTIONS, advisory: ["preview"] }
    const count = (id: string, mayFail: string) =>
      auditNodeLines({
        workflow: `jobs:\n  ${id}:\n${mayFail}    node-version: [22, 24, 26]\n`,
        manifest: {},
        options,
      }).length
    expect(count("test", "")).toBe(0)
    expect(count("preview", "")).toBe(3)
    expect(count("test", "    continue-on-error: true\n")).toBe(3)
  })

  it("asks for the Current line from the engines floor up, in the job the options name", () => {
    const list = (node: string, advisory: string[]) =>
      auditNodeLines({
        workflow: "jobs:\n  test:\n    node-version: [22, 24, 26]\n",
        manifest: { engines: { node } },
        options: { ...DEFAULT_CI_JOBS_OPTIONS, advisory },
        on: "2027-04-22",
      }).map((problem) => problem.slice(problem.lastIndexOf("add ")))
    expect(list(">=27", ["preview", "next"])).toEqual(["add 27.x to the advisory `preview` job"])
    expect(list(">=22", [])).toEqual(["add 27.x to the advisory `verify-current` job"])
    expect(list(">=28", [])).toEqual([])
  })

  it("passes a workflow whose gate jobs run every LTS line from the engines floor up", () => {
    expect(
      auditNodeLines({ workflow: NODE_WORKFLOW, manifest: { engines: { node: ">=22" } } }),
    ).toEqual([])
  })

  it("names an LTS line no gate job runs, and says what to add", () => {
    const withoutFloor = NODE_WORKFLOW.replace("            - 26\n", "")
    expect(
      auditNodeLines({ workflow: withoutFloor, manifest: { engines: { node: ">=22" } } }),
    ).toEqual([
      "no job that blocks a merge runs Node.js 26, which is in LTS support on 2026-12-23 (the Node.js release schedule read 2026-12-23); add 26.x to a gate job, such as the test matrix",
    ])
  })

  it("does not count a line that only an advisory or continue-on-error job runs", () => {
    const advisoryOnly = NODE_WORKFLOW.replace("            - 26\n", "").replace(
      "node-version: 27.x",
      "node-version: 26.x",
    )
    expect(
      auditNodeLines({ workflow: advisoryOnly, manifest: { engines: { node: ">=24" } } }),
    ).toHaveLength(1)
  })

  it("asks only for the lines at or above the engines floor", () => {
    const only26 = NODE_WORKFLOW.replace('node: [22.x, "24.x"]', "node: [26]")
    expect(
      auditNodeLines({ workflow: only26, manifest: { engines: { node: "^26.0.0" } } }),
    ).toEqual([])
    expect(
      auditNodeLines({ workflow: only26, manifest: { engines: { node: ">=24" } } }),
    ).toHaveLength(1)
    expect(auditNodeLines({ workflow: only26, manifest: {} })).toHaveLength(2)
  })

  it("asks for a Current line in the advisory job when the schedule has one", () => {
    const workflow = NODE_WORKFLOW.replace("node-version: 27.x", "node-version: 24.x")
    expect(
      auditNodeLines({
        workflow,
        manifest: { engines: { node: ">=22" } },
        options: DEFAULT_CI_JOBS_OPTIONS,
        on: "2027-04-22",
      }),
    ).toEqual([
      "no job runs Node.js 27, the Current line on 2027-04-22 (the Node.js release schedule read 2026-12-23); add 27.x to the advisory `verify-current` job",
    ])
    expect(
      auditNodeLines({
        workflow: NODE_WORKFLOW,
        manifest: { engines: { node: ">=22" } },
        options: DEFAULT_CI_JOBS_OPTIONS,
        on: "2027-04-22",
      }),
    ).toEqual([])
  })

  it("is off when the package.json says so", () => {
    const options = readCiJobsOptions({
      "internal-package-contract": { ciJobs: { nodeLines: false } },
    })
    expect(auditNodeLines({ workflow: "jobs:\n  test:\n", manifest: {}, options })).toEqual([])
  })

  it("holds this repository's own ci.yml to the schedule", () => {
    const manifest: unknown = JSON.parse(readFileSync("package.json", "utf8"))
    expect(
      auditNodeLines({
        workflow: readFileSync(".github/workflows/ci.yml", "utf8"),
        manifest,
        options: readCiJobsOptions(manifest),
      }),
    ).toEqual([])
  })
})
