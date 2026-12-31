// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  createSecurityKitCheck,
  judgeSecurityKit,
  readRecord,
  listWiredTestFiles,
} from "../checks/security-kit.js"
import { REPORT_DIR, createKitReport, reportFileName } from "../security/report.js"
import { CATEGORY_IDS, type Case, type CategoryId } from "../security/types.js"
import { makeContext, makeResult } from "./support.js"

const FILE = "test/security-kit.test.ts"
const WINDOW = {
  startedAt: "2026-12-23T10:00:00.000Z",
  completedAt: "2026-12-23T10:05:00.000Z",
  status: "completed" as const,
}
const DURING = new Date("2026-12-23T10:02:00.000Z")
const BEFORE = new Date("2026-12-22T10:02:00.000Z")

const getCaseOf = (category: CategoryId): Case => ({
  id: `${category}/x`,
  category,
  sources: ["none: test"],
  run: async () => ({ ok: true }),
})
const REASON = "No HTTP surface: the package exports functions only."
const ALL_SKIPPED = Object.fromEntries(CATEGORY_IDS.slice(1).map((id) => [id, REASON]))
const COMPLETE = { cases: [getCaseOf("prototype-pollution")], skip: ALL_SKIPPED }
/** The skip list with one category taken out. */
const getWithout = (skip: Readonly<Record<string, string>>, id: string): Record<string, string> =>
  Object.fromEntries(Object.entries(skip).filter(([key]) => key !== id))
const recordText = (kit: Parameters<typeof createKitReport>[0], at = DURING, file = FILE): string =>
  JSON.stringify(createKitReport(kit, file, at))

describe("SecurityKit's verdict", () => {
  it("passes a wired file whose record this run wrote, with every category run or skipped", () => {
    const verdict = judgeSecurityKit({
      wired: [FILE],
      records: [{ name: reportFileName(FILE), text: recordText(COMPLETE) }],
      tests: WINDOW,
    })
    expect(verdict).toEqual({
      outcome: "pass",
      rationale: `SecurityKit: 1 test file(s) run the kit; 1 categories run, ${String(CATEGORY_IDS.length - 1)} skipped with a reason.`,
    })
  })

  it("fails a package where no test file runs the kit, naming the file to add", () => {
    const verdict = judgeSecurityKit({ wired: [], records: [], tests: WINDOW })
    expect(verdict.outcome).toBe("fail")
    expect(verdict.rationale).toContain("Add test/security-kit.test.ts")
  })

  it("fails when Tests did not complete, because no record from this run can be trusted", () => {
    for (const tests of [undefined, { ...WINDOW, status: "timed_out" as const }]) {
      const verdict = judgeSecurityKit({
        wired: [FILE],
        records: [{ name: reportFileName(FILE), text: recordText(COMPLETE) }],
        tests,
      })
      expect(verdict.outcome).toBe("fail")
      expect(verdict.rationale).toContain("The Tests step did not complete")
    }
  })

  it("fails a wired file with no record, which means Vitest never ran it", () => {
    const verdict = judgeSecurityKit({ wired: [FILE], records: [], tests: WINDOW })
    expect(verdict.rationale).toContain(
      `${FILE} calls describeKit, but this run wrote no record for it`,
    )
  })

  it("fails a record written before this run's Tests step: a stale record never passes", () => {
    const verdict = judgeSecurityKit({
      wired: [FILE],
      records: [{ name: reportFileName(FILE), text: recordText(COMPLETE, BEFORE) }],
      tests: WINDOW,
    })
    expect(verdict.outcome).toBe("fail")
    expect(verdict.rationale).toContain("so it is from an earlier run")
  })

  it("fails a record that is not a kit record", () => {
    const verdict = judgeSecurityKit({
      wired: [FILE],
      records: [{ name: reportFileName(FILE), text: "{}" }],
      tests: WINDOW,
    })
    expect(verdict.rationale).toContain("is not a kit record")
  })

  it("fails a kit with a missing category, and a skip reason that defers the work", () => {
    const partial = getWithout(ALL_SKIPPED, "llm-features")
    const deferring = { ...partial, uploads: "We will add uploads later on." }
    const verdict = judgeSecurityKit({
      wired: [FILE],
      records: [
        {
          name: reportFileName(FILE),
          text: recordText({ cases: COMPLETE.cases, skip: deferring }),
        },
      ],
      tests: WINDOW,
    })
    expect(verdict.outcome).toBe("fail")
    expect(verdict.rationale).toContain('"llm-features" is neither run nor skipped')
    expect(verdict.rationale).toContain('Fix the skip reason for "uploads": it defers the work')
  })

  it("counts a category run in one kit as covered when another kit skips it", () => {
    const other = "test/http.test.ts"
    const libSkip = getWithout(ALL_SKIPPED, "authn-authz")
    // Each kit runs one category and skips every other one, so neither kit has a problem of its own.
    const httpKit = {
      cases: [getCaseOf("authn-authz")],
      skip: { ...libSkip, "prototype-pollution": REASON },
    }
    const libKit = {
      cases: [getCaseOf("prototype-pollution")],
      skip: { ...libSkip, "authn-authz": REASON },
    }
    const verdict = judgeSecurityKit({
      wired: [FILE, other],
      records: [
        { name: reportFileName(FILE), text: recordText(libKit) },
        { name: reportFileName(other), text: recordText(httpKit, DURING, other) },
      ],
      tests: WINDOW,
    })
    expect(verdict.outcome).toBe("pass")
  })
})

describe("SecurityKit's verdict, line by line", () => {
  const judge = (texts: Record<string, string>, wired = Object.keys(texts)) =>
    judgeSecurityKit({
      wired,
      records: Object.entries(texts).map(([file, text]) => ({ name: reportFileName(file), text })),
      tests: WINDOW,
    })
  const END = "Fix each line above, then run the contract again."

  it("puts each problem on its own line, and judges the categories only once every kit has a record", () => {
    const describeMissing = (file: string) =>
      `${file} calls describeKit, but this run wrote no record for it under ${REPORT_DIR}. Make sure Vitest runs ${file} (check its include patterns), then run the contract again.`
    expect(judge({}, ["a.test.ts", "b.test.ts"]).rationale).toBe(
      `SecurityKit: ${describeMissing("a.test.ts")}\n${describeMissing("b.test.ts")}\n${END}`,
    )
  })

  it("takes a record written at the first or the last moment of Tests, and none after it", () => {
    for (const at of [WINDOW.startedAt, WINDOW.completedAt])
      expect(judge({ [FILE]: recordText(COMPLETE, new Date(at)) }).outcome, at).toBe("pass")
    const after = "2026-12-23T10:05:00.001Z"
    expect(judge({ [FILE]: recordText(COMPLETE, new Date(after)) }).rationale).toBe(
      `SecurityKit: The record for ${FILE} was written at ${after}, outside this run's Tests step, so it is from an earlier run. Make sure Vitest runs ${FILE}, then run the contract again.\n${END}`,
    )
  })

  it("names a category no kit runs or skips, also when no kit reported it", () => {
    const [run, open, ...rest] = CATEGORY_IDS
    const record = {
      version: 1,
      file: FILE,
      generatedAt: DURING.toISOString(),
      categoriesRun: [run],
      skip: Object.fromEntries(rest.map((id) => [id, REASON])),
      problems: [],
    }
    expect(judge({ [FILE]: JSON.stringify(record) }).rationale).toBe(
      `SecurityKit: No kit runs or skips "${String(open)}". Add its cases, or add skip["${String(open)}"] with the reason it cannot apply.\n${END}`,
    )
  })

  it("judges the first kit's reason when two kits skip the same category", () => {
    const getRecord = (file: string, reason: string) =>
      JSON.stringify({
        version: 1,
        file,
        generatedAt: DURING.toISOString(),
        categoriesRun: CATEGORY_IDS.slice(1),
        skip: { [CATEGORY_IDS[0]]: reason },
        problems: [],
      })
    const LATER = "We will add these later on."
    expect(judge({ a: getRecord("a", REASON), b: getRecord("b", LATER) }).outcome).toBe("pass")
    expect(judge({ a: getRecord("a", LATER), b: getRecord("b", REASON) }).rationale).toContain(
      `Fix the skip reason for "${CATEGORY_IDS[0]}": it defers the work`,
    )
  })
})

describe("the SecurityKit check", () => {
  const WIRED =
    'import { describeKit } from "@maverickcer/internal-package-contract/security/vitest"\ndescribeKit({ cases: [] })\n'
  let root = ""
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(root, { recursive: true, force: true })
  })

  it("judges the package's own files and the records beside them, after Tests", async () => {
    root = mkdtempSync(path.join(tmpdir(), "security-kit-check-"))
    mkdirSync(path.join(root, "test"))
    writeFileSync(path.join(root, FILE), WIRED)
    const tests = makeResult({ ...WINDOW })
    const context = makeContext(makeResult({}), { dependencies: { Tests: tests } })
    const check = createSecurityKitCheck({ cwd: root })
    expect(check.run).toEqual(["node", "--version"])
    expect((await check.policy(context)).rationale).toContain("wrote no record for it")

    const folder = path.join(root, REPORT_DIR)
    mkdirSync(folder, { recursive: true })
    writeFileSync(path.join(folder, reportFileName(FILE)), recordText(COMPLETE))
    expect((await check.policy(context)).outcome).toBe("pass")
    expect((await check.policy(makeContext(makeResult({})))).rationale).toContain(
      "The Tests step did not complete",
    )

    vi.spyOn(process, "cwd").mockReturnValue(root)
    expect((await createSecurityKitCheck().policy(context)).outcome).toBe("pass")
  })

  it("reads real test files only, and lists them by path", async () => {
    root = mkdtempSync(path.join(tmpdir(), "security-kit-files-"))
    mkdirSync(path.join(root, "a"))
    for (const file of ["a/x.test.ts", "a-b.test.ts", "kit.ts"])
      writeFileSync(path.join(root, file), WIRED)
    symlinkSync(path.join(root, "kit.ts"), path.join(root, "linked.test.ts"))
    expect(await listWiredTestFiles(root)).toEqual(["a-b.test.ts", "a/x.test.ts"])
  })
})

describe("SecurityKit's record reader", () => {
  it("refuses a value that is no record, and a field of another type", () => {
    const good = {
      version: 1,
      file: FILE,
      generatedAt: DURING.toISOString(),
      categoriesRun: [],
      skip: {},
      problems: [],
    }
    expect(readRecord(JSON.stringify(good))).toEqual({
      file: FILE,
      generatedAt: DURING.getTime(),
      categoriesRun: [],
      skip: {},
      problems: [],
    })
    for (const text of ["null", "5", '"x"', "[]"]) expect(readRecord(text), text).toBeUndefined()
    for (const over of [
      { file: 5 },
      { generatedAt: 5 },
      { categoriesRun: [1] },
      { categoriesRun: undefined },
      { problems: undefined },
      { problems: "x" },
      { skip: null },
      { skip: "x" },
      { skip: [] },
      { skip: undefined },
    ])
      expect(readRecord(JSON.stringify({ ...good, ...over })), JSON.stringify(over)).toBeUndefined()
  })

  it("reads only own fields, so a polluted prototype cannot fill a missing one", () => {
    const proto = Object.prototype as Record<string, unknown>
    proto["categoriesRun"] = []
    proto["problems"] = []
    try {
      expect(
        readRecord(
          JSON.stringify({ version: 1, file: FILE, generatedAt: DURING.toISOString(), skip: {} }),
        ),
      ).toBeUndefined()
    } finally {
      delete proto["categoriesRun"]
      delete proto["problems"]
    }
  })

  it("refuses text that is not JSON, a wrong version, a bad time and a non-string reason", () => {
    const good = createKitReport(COMPLETE, FILE, DURING)
    expect(readRecord("not json")).toBeUndefined()
    expect(readRecord(JSON.stringify({ ...good, version: 2 }))).toBeUndefined()
    expect(readRecord(JSON.stringify({ ...good, generatedAt: "yesterday" }))).toBeUndefined()
    expect(readRecord(JSON.stringify({ ...good, skip: { uploads: 1 } }))).toBeUndefined()
    expect(readRecord(JSON.stringify(good))?.file).toBe(FILE)
  })
})

describe("SecurityKit's test-file scan", () => {
  let root: string | undefined
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  it("finds files that import describeKit from the kit and call it, and skips node_modules", async () => {
    root = mkdtempSync(path.join(tmpdir(), "security-kit-"))
    const write = (file: string, text: string): void => {
      mkdirSync(path.dirname(path.join(root as string, file)), { recursive: true })
      writeFileSync(path.join(root as string, file), text)
    }
    const wired =
      'import { describeKit } from "@maverickcer/internal-package-contract/security/vitest"\ndescribeKit({ cases: [] })\n'
    write("test/security-kit.test.ts", wired)
    write("test/unit/http.spec.mts", wired)
    write(
      "test/imports-only.test.ts",
      'import { describeKit } from "@maverickcer/internal-package-contract/security/vitest"\n',
    )
    write("test/calls-only.test.ts", "describeKit({ cases: [] })\n")
    write("node_modules/x/kit.test.ts", wired)
    expect(await listWiredTestFiles(root)).toEqual([
      "test/security-kit.test.ts",
      "test/unit/http.spec.mts",
    ])
  })
})

describe("the record describeKit writes", () => {
  it("names the test file with / separators and lists run categories in kit order", () => {
    const record = createKitReport(
      { cases: [getCaseOf("uploads"), getCaseOf("prototype-pollution")] },
      "test\\kit.test.ts",
      DURING,
    )
    expect(record.file).toBe("test/kit.test.ts")
    expect(record.categoriesRun).toEqual(["prototype-pollution", "uploads"])
    expect(record.problems.length).toBe(CATEGORY_IDS.length - 2)
    expect(reportFileName("test/unit/kit.test.ts")).toBe("test__unit__kit.test.ts.json")
  })
  it("names the record of a test on another Windows drive without the drive's colon", () => {
    expect(reportFileName("C:\\work\\kit.test.ts")).toBe("C____work__kit.test.ts.json")
  })
})
