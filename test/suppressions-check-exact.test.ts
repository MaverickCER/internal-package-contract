import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PACKAGE_ROOT } from "../checks/shared.js"
import { createSuppressionsCheck } from "../checks/suppressions.js"
import type { Suppression } from "../scripts/suppressions-scan.mjs"
import { writeFileAtomicAsync } from "../scripts/write-file-atomic.mjs"
import {
  COMPLETE_V2,
  makeContext,
  makeJsonParseFailure,
  makeJsonResult,
  makeResult,
} from "./support.js"

vi.mock("../scripts/write-file-atomic.mjs", { spy: true })

const make = (over: Partial<Suppression> = {}): Suppression => ({
  id: "suppression:eslint:no-console:src/a.ts:0123456789ab",
  domain: "eslint",
  rule: "no-console",
  directive: "eslint-disable-next-line",
  file: "src/a.ts",
  line: 3,
  reason: "",
  blockReason: "",
  blanket: false,
  documented: false,
  closing: false,
  ...over,
})
const getNumbered = (n: number) =>
  make({
    id: `suppression:eslint:no-console:src/f${String(n).padStart(2, "0")}.ts:0123456789ab`,
    file: `src/f${String(n).padStart(2, "0")}.ts`,
    line: n,
  })

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-suppressions-exact-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

const REGISTRY = ".repo-contract/exceptions/suppressions.json"
const writeRegistry = (text: string) => {
  mkdirSync(path.join(cwd, ".repo-contract/exceptions"), { recursive: true })
  writeFileSync(path.join(cwd, REGISTRY), text)
}
const record = (s: Suppression, over: Record<string, unknown> = {}) => ({
  id: s.id,
  version: 2,
  justification: "Generated.",
  domain: s.domain,
  rule: s.rule,
  file: s.file,
  anchor: s.id.split(":").at(-1),
  ...COMPLETE_V2,
  ...over,
})
const run = (found: Suppression[], files = 12) =>
  createSuppressionsCheck().policy(
    makeContext(makeJsonResult({ ok: true, files, suppressions: found })),
  )

describe("createSuppressionsCheck()", () => {
  it("runs the scan script and reads its JSON", () => {
    const check = createSuppressionsCheck()
    expect(check.run).toEqual([
      "node",
      path.join(PACKAGE_ROOT, "scripts", "check-suppressions.mjs"),
    ])
    expect(check.output).toEqual({ format: "json" })
  })

  it("fails when the scan output is unusable, or the scan says it failed", async () => {
    expect(
      await createSuppressionsCheck().policy(
        makeContext(makeJsonParseFailure("bad", { stdout: "x" })),
      ),
    ).toEqual({
      outcome: "fail",
      rationale:
        "Suppressions: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\nx",
    })
    expect(
      await createSuppressionsCheck().policy(makeContext(makeResult({ status: "timed_out" }))),
    ).toEqual({
      outcome: "fail",
      rationale: "node did not run to completion (status: timed_out).",
    })
    expect(
      await createSuppressionsCheck().policy(
        makeContext(makeJsonResult({ ok: false, error: "no tsc" })),
      ),
    ).toEqual({
      outcome: "fail",
      rationale:
        "Suppressions: could not scan the repository: no tsc Fix that, then run the check again.",
    })
  })

  it("lists the registry's load errors, one per line", async () => {
    writeRegistry(JSON.stringify({ exceptions: [{ id: "suppression:x", version: 3 }] }))
    const result = await run([])
    expect(result.outcome).toBe("fail")
    const lines = result.rationale.split("\n")
    expect(lines[0]).toBe(`Suppressions: ${REGISTRY} failed to load. Fix each error:`)
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines.slice(1)) expect(line.startsWith("- ")).toBe(true)
    expect(result.rationale).toContain("version must be the number 2")
  })

  it("describes each undocumented suppression: where, which directive, which rule, why, and its id", async () => {
    const named = make()
    const blanket = make({
      id: "suppression:eslint:*:src/b.ts:aaaaaaaaaaaa",
      rule: "*",
      file: "src/b.ts",
      line: 9,
      directive: "eslint-disable",
      blanket: true,
      documented: false,
    })
    const result = await run([named, blanket])
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Suppressions: 2 problem(s). Give each suppression a reason where it is written (`-- why`), or record it in .repo-contract/exceptions/suppressions.json:",
        "- src/a.ts:3 eslint-disable-next-line no-console: no reason given (id suppression:eslint:no-console:src/a.ts:0123456789ab)",
        "- src/b.ts:9 eslint-disable: blanket (names no rule, or a form that never says what it excuses) (id suppression:eslint:*:src/b.ts:aaaaaaaaaaaa)",
      ].join("\n"),
    })
  })

  it("accepts a suppression with a complete record, and names what an incomplete one lacks", async () => {
    const s = make()
    writeRegistry(JSON.stringify({ exceptions: [record(s)] }))
    expect((await run([s])).outcome).toBe("pass")
    writeRegistry(JSON.stringify({ exceptions: [record(s, { constraint: "" })] }))
    const result = await run([s])
    expect(result.outcome).toBe("fail")
    expect(result.rationale.split("\n")[1]).toBe(
      "- src/a.ts:3 eslint-disable-next-line no-console: no reason given; its record is incomplete (missing: constraint) (id suppression:eslint:no-console:src/a.ts:0123456789ab)",
    )
    writeRegistry(JSON.stringify({ exceptions: [record(s, { constraint: "", residualRisk: "" })] }))
    expect((await run([s])).rationale.split("\n")[1]).toContain(
      "(missing: constraint, residualRisk)",
    )
  })

  it("fails a record whose suppression is gone or now documented, counting it with the others", async () => {
    const s = make()
    const gone = make({
      id: "suppression:eslint:no-console:src/gone.ts:bbbbbbbbbbbb",
      file: "src/gone.ts",
    })
    writeRegistry(JSON.stringify({ exceptions: [record(gone)] }))
    const result = await run([s])
    expect(result.outcome).toBe("fail")
    expect(result.rationale.split("\n")).toEqual([
      "Suppressions: 2 problem(s). Give each suppression a reason where it is written (`-- why`), or record it in .repo-contract/exceptions/suppressions.json:",
      "- src/a.ts:3 eslint-disable-next-line no-console: no reason given (id suppression:eslint:no-console:src/a.ts:0123456789ab)",
      `- Stale record in ${REGISTRY}: "${gone.id}"; that suppression is gone or now gives its reason; delete this entry.`,
    ])
    const onlyStale = await run([make({ documented: true, reason: "because" })])
    expect(onlyStale.rationale).toContain("Suppressions: 1 problem(s).")
  })

  it("lists every offender, however many there are", async () => {
    const result = await run(Array.from({ length: 300 }, (_, i) => getNumbered(i)))
    expect(result.rationale).toContain("Suppressions: 300 problem(s).")
    expect(result.rationale.split("\n")).toHaveLength(301)
    const unlisted = Array.from(
      { length: 300 },
      (_, i) => `- src/f${String(i).padStart(2, "0")}.ts:`,
    ).filter((start) => !result.rationale.includes(start))
    expect(unlisted, "each offender has its own line").toEqual([])
    expect(result.rationale).not.toMatch(/\bmore\.$/mu)
  })

  it("passes, saying what it found, when every suppression gives its reason", async () => {
    expect(await run([], 5)).toEqual({
      outcome: "pass",
      rationale: "Suppressions: none in 5 file(s).",
    })
    const documented = [
      make({ documented: true, reason: "x" }),
      make({ documented: true, reason: "y", domain: "stryker" }),
      make({ closing: true, domain: "stryker" }),
    ]
    expect(await run(documented, 7)).toEqual({
      outcome: "pass",
      rationale: "Suppressions: 2 in 7 file(s) (eslint 1, stryker 1), every one gives its reason.",
    })
  })
})

describe("createSuppressionsCheck() with records from before ids carried the full digest", () => {
  const FULL = "0123456789ab" + "c".repeat(52)
  const current = make({ id: `suppression:eslint:no-console:src/a.ts:${FULL}` })
  const legacy = make({ id: "suppression:eslint:no-console:src/a.ts:0123456789ab" })

  it("matches a 12-hex id that starts the full digest, and rewrites it to the full id (accept-and-rewrite)", async () => {
    writeRegistry(
      `${JSON.stringify({ exceptions: [record(legacy, { justification: "Kept as written." })] }, null, 2)}\n`,
    )
    const result = await run([current])
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toContain(
      `Rewrote 1 short record id(s) in ${REGISTRY} to their full ids; commit that file.`,
    )
    const written = JSON.parse(readFileSync(path.join(cwd, REGISTRY), "utf8")) as {
      exceptions: Record<string, unknown>[]
    }
    expect(written.exceptions).toEqual([record(current, { justification: "Kept as written." })])
    // Read again, the record matches by its full id, and nothing is rewritten.
    const again = await run([current])
    expect(again.outcome).toBe("pass")
    expect(again.rationale).not.toContain("Rewrote")
  })

  it("says to commit the rewritten file on a run that fails for another reason", async () => {
    writeRegistry(
      `${JSON.stringify({ exceptions: [record(legacy, { justification: "Kept as written." })] }, null, 2)}\n`,
    )
    const result = await run([current, getNumbered(0)])
    expect(result.outcome).toBe("fail")
    expect(result.rationale.split("\n").at(-1)).toBe(
      `Rewrote 1 short record id(s) in ${REGISTRY} to their full ids; commit that file.`,
    )
  })

  it("leaves every other record as it was when it rewrites one", async () => {
    const other = getNumbered(0)
    const kept = record(other, { justification: "Not renamed." })
    writeRegistry(JSON.stringify({ exceptions: [kept, record(legacy)] }))
    expect((await run([current, other])).outcome).toBe("pass")
    const written = JSON.parse(readFileSync(path.join(cwd, REGISTRY), "utf8")) as {
      exceptions: unknown[]
    }
    expect(written.exceptions).toEqual([kept, record(current)])
  })

  it("fails, with what to do, when it cannot rewrite the file", async () => {
    writeRegistry(JSON.stringify({ exceptions: [record(legacy)] }))
    vi.mocked(writeFileAtomicAsync).mockRejectedValueOnce(new Error("EISDIR: planted"))
    const result = await run([current])
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toMatch(
      /^Suppressions: could not rewrite 1 short record id\(s\) in \.repo-contract\/exceptions\/suppressions\.json to their full ids: EISDIR.*\. Check that the file is writable, then run the check again\.$/u,
    )
  })

  it("does not match a 12-hex id that does not start the full digest", async () => {
    const other = make({ id: "suppression:eslint:no-console:src/a.ts:ffffffffffff" })
    writeRegistry(JSON.stringify({ exceptions: [record(other)] }))
    const result = await run([current])
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(`(id ${current.id})`)
    expect(result.rationale).toContain(`Stale record in ${REGISTRY}: ${JSON.stringify(other.id)}`)
    expect(readFileSync(path.join(cwd, REGISTRY), "utf8")).toContain("ffffffffffff")
  })

  it("does not match a short id for another file, even with the same prefix", async () => {
    const elsewhere = make({
      id: "suppression:eslint:no-console:src/b.ts:0123456789ab",
      file: "src/b.ts",
    })
    writeRegistry(JSON.stringify({ exceptions: [record(elsewhere)] }))
    expect((await run([current])).outcome).toBe("fail")
  })
})
