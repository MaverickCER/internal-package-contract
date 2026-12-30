import { describe, expect, it } from "vitest"
import { createAmbientCapabilitiesCheck } from "../checks/ambient-capabilities.js"
import { decode, fold } from "../scripts/ambient/fold.mjs"
import {
  MIN_REASON,
  getEntrySpans,
  getMarkerSpans,
  normalizeGoverned,
  getReasonProblem,
} from "../scripts/ambient/governed.mjs"
import { findHits, normalizeConfig, scanFiles } from "../scripts/ambient/scan.mjs"
import { run as ambientTool } from "../scripts/package-tools/ambient.mjs"
import { makeContext, makeJsonResult } from "./support.js"

const getFile = (name: string, text: string) => ({ name, content: Buffer.from(text) })
const REASON =
  "The script is a string handed to the spawned node child; it reads CI there, not here."
const getEntry = (over: object = {}) => ({
  file: "dist/run.js",
  marker: "runner",
  capability: "env",
  target: "the node -e child started by runChild",
  reason: REASON,
  ...over,
})
const getGovernedConfig = (entries: object[], capabilities: object = { env: [] }) =>
  normalizeConfig({ ...capabilities, governedText: entries }).config
const scan = (files: ReturnType<typeof getFile>[], config: object) =>
  scanFiles({ files, manifest: {}, config })
const getWrapped = (body: string) =>
  `const a = 1\n// ipc-governed:begin runner\n${body}\n// ipc-governed:end runner\nconst b = 2\n`

describe("a needle built from pieces is still caught", () => {
  const spellings: Record<string, string> = {
    concatenation: 'const e = ("process" + ".env").length',
    "concatenation with a property": 'const e = process["en" + "v"]',
    "single-quoted pieces": "const e = process['e' + 'nv']",
    "template parts": "const e = process[`en${'v'}`]",
    "template with literal join": "const e = `process${'.env'}`",
    "String.fromCharCode":
      'const e = String.fromCharCode(112, 114, 111, 99, 101, 115, 115) + ".env"',
    "bracket access, joined key": 'const e = process[["e", "n", "v"].join("")]',
    "bracket access, concat call": 'const e = process["e".concat("nv")]',
    "bracket access, escaped key": 'const e = process["\\x65nv"]',
    "optional chain": 'const e = process?.["env"]',
    "computed property in a pattern": 'const { ["en" + "v"]: e } = process',
    destructuring: "const { env } = process",
    "split across lines": "const e = process\n  . env",
    globalThis: "const { env: e } = globalThis.process",
  }
  for (const [name, text] of Object.entries(spellings)) {
    it(`finds process.env written as ${name}`, () => {
      expect(findHits(text, "env").map(({ hit }) => hit)).toContain("process.env")
      expect(scan([getFile("a.js", text)], { env: [] }).violations).toEqual([
        { file: "a.js", capability: "env", hit: "process.env" },
      ])
    })
  }
  it("finds a module name built from pieces", () => {
    for (const text of [
      'require("child" + "_process")',
      'import("node:" + "child_process")',
      "require(['child', 'process'].join('_'))",
      'import { x } from "child_" + "process"',
      "require(`child${'_process'}`)",
      "require(String.fromCharCode(99,104,105,108,100,95,112,114,111,99,101,115,115))",
    ]) {
      const hits = scan([getFile("a.js", text)], { child_process: [] }).violations
      expect(hits.length, text).toBe(1)
    }
    expect(
      scan([getFile("a.js", 'require("f" + "s")')], { fs: [] }).violations.map((v) => v.capability),
    ).toEqual(["fs"])
  })
  it("leaves text that only looks like one alone", () => {
    for (const text of [
      'const a = "process" + "or"',
      'const e = process["en" + "vironment"]',
      "const e = myprocess.env",
      "const { envelope } = process",
      'const s = "a" + b + ".env"',
      "const key = name; process[key]",
    ]) {
      expect(findHits(text, "env"), text).toEqual([])
    }
  })
  it("keeps the line a hit was written on", () => {
    const text = 'a\nb\nconst e = process["en" +\n  "v"]\nc\n'
    expect(findHits(text, "env")).toEqual([{ hit: "process.env", line: 3 }])
    expect(fold(text).split("\n")).toHaveLength(text.split("\n").length)
  })
  it("decodes the escapes a literal may hold", () => {
    expect(decode('"a\\nb\\t\\u0041\\u{42}\\x43\\0\\q"')).toBe("a\nb\tABC\0q")
    expect(decode("'x'")).toBe("x")
  })
})

describe("normalizeGoverned", () => {
  const capabilities = ["child_process", "fs", "env"]
  it("accepts a line range or a marker pair", () => {
    expect(
      normalizeGoverned([getEntry(), getEntry({ marker: undefined, lines: [3, 9] })], capabilities),
    ).toEqual({
      entries: [getEntry(), getEntry({ marker: undefined, lines: [3, 9] })],
      problems: [],
    })
  })
  it("says what is wrong with each mistake", () => {
    expect(normalizeGoverned({}, capabilities).problems).toEqual([
      '"ambientCapabilities.governedText" must be a list of entries (file, lines or marker, capability, target, reason).',
    ])
    expect(normalizeGoverned([3], capabilities).problems).toEqual([
      '"ambientCapabilities.governedText[0]" must be an object. Write it as { file, lines or marker, capability, target, reason }.',
    ])
    const getProblems = (over: object) =>
      normalizeGoverned([getEntry(over)], capabilities).problems.join("\n")
    expect(getProblems({ extra: 1 })).toContain('governedText[0].extra" is not one of')
    expect(getProblems({ file: "" })).toContain('governedText[0].file" must name a file')
    expect(getProblems({ lines: [1, 2] })).toContain(
      'governedText[0]" needs exactly one of "lines"',
    )
    expect(getProblems({ marker: undefined })).toContain(
      'governedText[0]" needs exactly one of "lines"',
    )
    expect(getProblems({ marker: "a b" })).toContain('governedText[0].marker" must be a name')
    for (const lines of [[2, 1], [0, 3], [1], "1-2", [1.5, 2]]) {
      expect(getProblems({ marker: undefined, lines })).toContain(
        'governedText[0].lines" must be [first, last]',
      )
    }
    expect(getProblems({ capability: "network" })).toContain(
      'capability" must be one of child_process, fs, env',
    )
    expect(getProblems({ target: " " })).toContain('target" must name the process')
    expect(getProblems({ reason: "short" })).toContain(`at least ${String(MIN_REASON)} characters`)
  })
  it("refuses a reason that puts the span off", () => {
    expect(getReasonProblem(REASON)).toBeUndefined()
    expect(getReasonProblem(undefined)).toContain("at least")
    for (const word of ["later", "TODO", "tbd", "for now", "temporary", "soon", "eventually"]) {
      expect(getReasonProblem(`${REASON} Revisit ${word}.`), word).toContain(`it says "${word}"`)
    }
  })
  it("is read from the package's settings", () => {
    expect(
      normalizeConfig({ env: [], governedText: [getEntry({ reason: "x" })] }).problems,
    ).toHaveLength(1)
    expect(normalizeConfig({ governedText: [getEntry()] })).toEqual({
      config: { forbiddenDependencies: [], governedText: [getEntry()] },
      problems: [],
    })
  })
})

describe("spans", () => {
  it("finds the lines between a begin and an end comment", () => {
    expect(getMarkerSpans(getWrapped("x\ny"), "runner")).toEqual({ spans: [[3, 4]] })
    expect(
      getMarkerSpans(
        "// ipc-governed:begin a\nx\n// ipc-governed:end a\n// ipc-governed:begin a\ny\nz\n// ipc-governed:end a",
        "a",
      ),
    ).toEqual({
      spans: [
        [2, 2],
        [5, 6],
      ],
    })
  })
  it("does not mistake one marker for another that starts with its name", () => {
    expect(
      getMarkerSpans("// ipc-governed:begin runner-2\nx\n// ipc-governed:end runner-2", "runner")
        .problem,
    ).toContain("neither")
  })
  it("names what is wrong with the pairs", () => {
    expect(getMarkerSpans("a", "m").problem).toContain("neither")
    expect(getMarkerSpans("// ipc-governed:begin m\nx", "m").problem).toContain("has no")
    expect(getMarkerSpans("x\n// ipc-governed:end m", "m").problem).toContain("closes no span")
    expect(
      getMarkerSpans("// ipc-governed:begin m\n// ipc-governed:begin m", "m").problem,
    ).toContain("opens inside")
  })
  it("checks a line range against the file", () => {
    // An entry located by lines, with no marker: exactOptionalPropertyTypes forbids `marker: undefined`.
    const { file, capability, target, reason } = getEntry()
    const byLines = { file, capability, target, reason }
    expect(getEntrySpans({ ...byLines, lines: [1, 3] }, "a\nb\nc")).toEqual({
      spans: [[1, 3]],
    })
    expect(getEntrySpans({ ...byLines, lines: [1, 4] }, "a\nb\nc").problem).toContain(
      "past the end",
    )
  })
})

describe("governed child-process text", () => {
  const script = 'const script = "if (process.env.GITHUB_ACTIONS) run()"'
  it("lists the span with its reason, and still fails what is outside it", () => {
    const text = `${getWrapped(script)}const k = process.env.HOME\n`
    const result = scan([getFile("dist/run.js", text)], getGovernedConfig([getEntry()]))
    expect(result.governed).toEqual([
      {
        file: "dist/run.js",
        span: "3-3",
        capability: "env",
        target: "the node -e child started by runChild",
        reason: REASON,
        hits: ["process.env"],
      },
    ])
    expect(result.violations).toEqual([
      { file: "dist/run.js", capability: "env", hit: "process.env" },
    ])
    expect(result.stale).toEqual([])
  })
  it("passes the file when every read is inside a span, and still lists the span", () => {
    const result = scan(
      [getFile("dist/run.js", getWrapped(script))],
      getGovernedConfig([getEntry()]),
    )
    expect(result.violations).toEqual([])
    expect(result.governed).toHaveLength(1)
  })
  it("governs only the span in the file it names, and lists what that span holds", () => {
    const body = getWrapped('require("child_process")')
    const text = `const a = "node:child_process"\n${body}import("child_process")\n`
    const files = [getFile("dist/a.js", text), getFile("dist./run.js", text)]
    const entry = getEntry({ file: "dist./run.js", capability: "child_process" })
    const result = scan(files, getGovernedConfig([entry], { child_process: [] }))
    expect(result.governed).toMatchObject([
      { file: "dist./run.js", span: "4-4", hits: ['require("child_process")'] },
    ])
    expect(result.violations).toEqual([
      { file: "dist/a.js", capability: "child_process", hit: "node:child_process" },
      { file: "dist./run.js", capability: "child_process", hit: "node:child_process" },
    ])
    // A read on the governed line of another file is not governed.
    const other = scan(
      [getFile("dist/a.js", `\n\n${script}\n`), getFile("dist/run.js", getWrapped(script))],
      getGovernedConfig([getEntry()]),
    )
    expect(other.violations).toEqual([{ file: "dist/a.js", capability: "env", hit: "process.env" }])
  })
  it("governs by line range as well as by marker", () => {
    const text = `a\n${script}\nb\n`
    const config = getGovernedConfig([getEntry({ marker: undefined, lines: [2, 2] })])
    expect(scan([getFile("dist/run.js", text)], config)).toMatchObject({
      violations: [],
      governed: [{ span: "2-2" }],
    })
    const moved = getGovernedConfig([getEntry({ marker: undefined, lines: [3, 3] })])
    expect(scan([getFile("dist/run.js", text)], moved).violations).toHaveLength(1)
  })
  it("governs a read built from pieces just the same, and only its own capability", () => {
    const body = 'const s = process["en" + "v"]; require("child" + "_process")'
    const result = scan(
      [getFile("dist/run.js", getWrapped(body))],
      getGovernedConfig([getEntry()], { env: [], child_process: [] }),
    )
    expect(result.violations).toEqual([
      { file: "dist/run.js", capability: "child_process", hit: 'require("child_process")' },
    ])
    expect(result.governed).toHaveLength(1)
  })
  it("never counts the span as scanned clean: it is reported even when the file reads nothing else", () => {
    const result = scan(
      [getFile("dist/run.js", getWrapped(script))],
      getGovernedConfig([getEntry()]),
    )
    expect(result.checked).toBe(1)
    expect(result.governed.map(({ reason }) => reason)).toEqual([REASON])
  })
  describe("stale entries", () => {
    const getStale = (
      text: string | undefined,
      over: object = {},
      capabilities: object = { env: [] },
    ) =>
      scan(
        text === undefined ? [] : [getFile("dist/run.js", text)],
        getGovernedConfig([getEntry(over)], capabilities),
      ).stale
    it("fails an entry for a file that is not in the package", () => {
      const [found] = getStale(undefined)
      expect(found).toMatchObject({ file: "dist/run.js", span: "marker runner" })
      expect(found?.problem).toContain("no JavaScript file")
      expect(found?.fix).toContain("remove this")
      expect(getStale("x", { file: "dist/run.d.ts" })).toHaveLength(1)
    })
    it("fails a span that holds no read of its capability", () => {
      const [found] = getStale(getWrapped("const a = 1"))
      expect(found).toEqual({
        file: "dist/run.js",
        span: "3-3",
        capability: "env",
        problem: 'lines 3-3 hold no read of "env".',
        fix: "Remove this governed entry, or move it to the lines that hold the read.",
      })
    })
    it("fails a span with a read before it and one after it, but none inside", () => {
      const text = `${script}\n${getWrapped("const a = 1")}${script}\n`
      expect(getStale(text)).toMatchObject([{ span: "4-4" }])
    })
    it("fails a span whose read is another capability's", () => {
      expect(getStale(getWrapped('require("node:fs")'))).toHaveLength(1)
    })
    it("fails markers that are missing or unpaired, and lines past the end", () => {
      expect(getStale(script)[0]?.problem).toContain("neither")
      expect(getStale("// ipc-governed:begin runner\nx")[0]?.fix).toContain(
        "begin and end comments",
      )
      expect(getStale(script, { marker: undefined, lines: [1, 9] })).toEqual([
        {
          file: "dist/run.js",
          span: "lines 1-9",
          capability: "env",
          problem: "lines 1-9 reach past the end of the file, which has 1 lines.",
          fix: "Correct the line range to the span in the shipped file.",
        },
      ])
    })
    it("fails a capability the package does not forbid", () => {
      expect(getStale(getWrapped(script), {}, { fs: [] })).toMatchObject([
        {
          problem: '"env" is not forbidden for this package, so nothing here needs governing.',
          fix: 'Remove this "governedText" entry, or add "env" to "ambientCapabilities".',
        },
      ])
    })
    it("fails a file that is already an allowed entry point", () => {
      const result = scanFiles({
        files: [getFile("dist/run.js", getWrapped(script))],
        manifest: { bin: "dist/run.js" },
        config: getGovernedConfig([getEntry()], { env: ["bin"] }),
      })
      expect(result.stale).toMatchObject([
        {
          problem: 'dist/run.js is already an allowed entry point for "env".',
          fix: 'Remove this "governedText" entry.',
        },
      ])
    })
    it("fails a span in a file the scan does not read", () => {
      expect(
        scan(
          [getFile("node_modules/x/run.js", getWrapped(script))],
          getGovernedConfig([getEntry({ file: "node_modules/x/run.js" })]),
        ).stale,
      ).toHaveLength(1)
    })
    it("accepts a file written with a leading ./", () => {
      expect(
        scan(
          [getFile("dist/run.js", getWrapped(script))],
          getGovernedConfig([getEntry({ file: "./dist/run.js" })]),
        ),
      ).toMatchObject({ stale: [], governed: [{ file: "dist/run.js" }] })
    })
  })
})

const judge = (value: unknown) =>
  createAmbientCapabilitiesCheck().policy(makeContext(makeJsonResult(value)))
const SPAN = {
  file: "dist/run.js",
  span: "3-5",
  capability: "env",
  target: "the node -e child",
  reason: REASON,
}

describe("the check's output for governed text", () => {
  it("passes with every governed span listed, and says they were not scanned clean", async () => {
    const result = await judge({ ok: true, state: "clean", checked: 4, governed: [SPAN] })
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toBe(
      [
        "AmbientCapabilities: none of the 4 shipped file(s) reaches a capability the package must be handed outside the 1 governed span(s) below, and no forbidden dependency is declared. The governed spans are not scanned clean: each is text a child process runs, held to its reason.",
        `governed: child-process text - dist/run.js lines 3-5 (env; runs in the node -e child) - ${REASON}`,
      ].join("\n"),
    )
  })
  it("fails a stale span with its fix, and lists the governed ones beside it", async () => {
    const result = await judge({
      ok: true,
      state: "violations",
      violations: [],
      stale: [{ file: "a.js", span: "1-2", problem: "holds no read.", fix: "Remove it." }],
      governed: [SPAN],
    })
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toBe(
      [
        "AmbientCapabilities: the package that would be published reaches what it must be handed (1 finding(s)):",
        "- stale governed span a.js 1-2: holds no read. Remove it.",
        `governed: child-process text - dist/run.js lines 3-5 (env; runs in the node -e child) - ${REASON}`,
      ].join("\n"),
    )
  })
})

describe("tool ambient output for governed text", () => {
  const run = (report: object) => {
    const out: string[] = []
    const err: string[] = []
    const code = ambientTool({
      argv: [],
      cwd: "/x",
      io: { writeOut: (t) => out.push(t), writeError: (t) => err.push(t) },
      hooks: { inspect: () => report },
    })
    return { code, out: out.join(""), err: err.join("") }
  }
  it("lists the spans on a pass and on a failure", () => {
    expect(run({ state: "clean", checked: 2, governed: [SPAN] })).toEqual({
      code: 0,
      out: `[ambient] none of the 2 shipped file(s) reaches what it must be handed, outside the governed spans below.\n[ambient] governed: child-process text, dist/run.js lines 3-5 (env; runs in the node -e child): ${REASON}\n`,
      err: "",
    })
    const two = run({ state: "clean", checked: 2, governed: [SPAN, SPAN] })
    expect(two.out.split("\n").map((line) => line.slice(0, 19))).toEqual([
      "[ambient] none of t",
      "[ambient] governed:",
      "[ambient] governed:",
      "",
    ])
    const failed = run({
      state: "violations",
      violations: [],
      stale: [{ file: "a.js", span: "1-2", problem: "holds no read.", fix: "Remove it." }],
      governed: [SPAN],
    })
    expect(failed.code).toBe(1)
    expect(failed.err).toContain("- stale governed span a.js 1-2: holds no read. Remove it.\n")
    expect(failed.err).toContain("governed: child-process text, dist/run.js lines 3-5")
  })
})
