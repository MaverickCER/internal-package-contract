import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBehaviorChangesCheck } from "../checks/behavior-changes.js"
import {
  getLostExpectations,
  getStatements,
  listExpectations,
  scanBehavior,
} from "../scripts/behavior-changes.mjs"
import { getEmptyHooksPath, makeContext, makeJsonResult, makeResult } from "./support.js"

/** Each expectation of `text` as `<test> | <expectation>`. */
const list = (text: string, file = "a.test.ts"): string[] =>
  listExpectations(file, text).map(({ test, expectation }) => `${test} | ${expectation}`)

describe("listExpectations()", () => {
  it("names each whole expectation by the titles around it", () => {
    expect(
      list(`
        describe("add", () => {
          it("adds", async () => {
            const sum = add(1, 2)
            expect(sum).toBe(3)
            await expect(later()).rejects.toThrow("no")
          })
          test(\`adds \${kind}\`, () => { assert.equal(add(1), 1); assertSum(2) })
        })
        expect(outside).toBe(1)
      `),
    ).toEqual([
      "add > adds | expect ( sum ) . toBe ( 3 )",
      'add > adds | expect ( later ( ) ) . rejects . toThrow ( "no" )',
      "add > `adds ${ kind }` | assert . equal ( add ( 1 ) , 1 )",
      "add > `adds ${ kind }` | assertSum ( 2 )",
      " | expect ( outside ) . toBe ( 1 )",
    ])
  })

  it("reads the same expectation through another layout, a comment and a trailing comma", () => {
    const one = list('it("a", () => { expect(f([1, 2])).toEqual({ a: 1 }) })')
    const other = list(`it('a', () => {
      expect(
        f([1, 2,]), // why
      ).toEqual({ a: 1, })
    })`)
    expect(other).toEqual(one)
    expect(one).toEqual(["a | expect ( f ( [ 1 , 2 ] ) ) . toEqual ( { a : 1 } )"])
  })

  it("reads past a pattern that holds two slashes", () => {
    expect(
      list('it("a", () => { expect(x).toMatch(/https:\\/\\//u); expect(y).toBe(2) })'),
    ).toEqual(["a | expect ( x ) . toMatch ( /https:\\/\\//u )", "a | expect ( y ) . toBe ( 2 )"])
  })

  it("counts the table of an each, however it is written", () => {
    expect(list('it.each([[1, 2]])("adds %i", (a, b) => { expect(f(a)).toBe(b) })')).toEqual([
      "adds %i | [ [ 1 , 2 ] ]",
      "adds %i | expect ( f ( a ) ) . toBe ( b )",
    ])
    expect(list('describe("g", () => { it.each([1])("adds", () => {}) })')).toEqual([
      "g > adds | [ 1 ]",
    ])
    const [table, ...rest] = list(
      'describe.each`a | b\n${1} | ${2}`("t", () => { expect(a).toBe(b) })',
    )
    expect(table).toContain("${ 1 } |")
    expect(rest).toEqual(["t | expect ( a ) . toBe ( b )"])
  })

  it("reads nothing from a skipped or unwritten test, and everything from one under a condition", () => {
    expect(list('it.skip("a", () => { expect(1).toBe(1) })')).toEqual([])
    expect(list('describe.skip("a", () => { it("b", () => { expect(1).toBe(1) }) })')).toEqual([])
    expect(list('it.todo("a")')).toEqual([])
    expect(list('it.skip.each([1])("a", () => { expect(1).toBe(1) })')).toEqual([])
    expect(list('it.skip.each`a\n${1}`("a", () => { expect(1).toBe(1) })')).toEqual([])
    expect(list('it.skipIf(old)("a", () => { expect(1).toBe(1) })')).toEqual([
      "a | old",
      "a | expect ( 1 ) . toBe ( 1 )",
    ])
  })

  it("reads an expectation inside a call that is not a test, and a test with no title as no test", () => {
    expect(list("for (const x of all) check(() => { expect(x).toBe(1) })")).toEqual([
      " | expect ( x ) . toBe ( 1 )",
    ])
    expect(list("it(); run(it); (() => {})()")).toEqual([])
  })

  it("reads each entry of a snapshot file", () => {
    const text =
      "// Vitest Snapshot\n\nexports[`a > b 1`] = `\n{\n  x: 1\n}\n`;\n\nexports[`c 1`] = `2`;\n"
    expect(listExpectations("a.test.ts.snap", text)).toEqual([
      { test: "a > b 1", expectation: "\n{\n  x: 1\n}\n" },
      { test: "c 1", expectation: "2" },
    ])
  })
})

describe("getLostExpectations()", () => {
  const all = (test: string, ...expectations: string[]) =>
    expectations.map((expectation) => ({ test, expectation }))

  it("loses nothing when tests are added, moved or given a new title", () => {
    expect(getLostExpectations(all("a", "1", "2"), all("a", "2", "1", "3"))).toEqual([])
    expect(getLostExpectations(all("a", "1", "2"), all("b", "2", "1"))).toEqual([])
  })

  it("loses what is gone, what reads differently, and one of two that were the same", () => {
    expect(getLostExpectations(all("a", "1", "2"), all("a", "1", "3"))).toEqual(all("a", "2"))
    expect(getLostExpectations(all("a", "1", "1"), all("a", "1"))).toEqual(all("a", "1"))
    expect(getLostExpectations(all("a", "1"), [])).toEqual(all("a", "1"))
  })

  it("takes a new title for the old test only with the same expectations, and never an existing test", () => {
    expect(getLostExpectations(all("a", "1"), all("b", "1", "2"))).toEqual(all("a", "1"))
    const before = [...all("a", "1"), ...all("b", "1")]
    expect(getLostExpectations(before, all("b", "1"))).toEqual(all("a", "1"))
    expect(getLostExpectations(before, all("c", "1"))).toEqual(all("b", "1"))
    const after = [...all("a", "2"), ...all("b", "1")]
    expect(getLostExpectations(all("a", "1"), after)).toEqual(all("a", "1"))
  })
})

describe("getStatements()", () => {
  it("reads a line that says something, in either spelling and any case", () => {
    expect(getStatements("Text\nBehavior change: x\nbehaviour unchanged: y\n")).toEqual([
      "change",
      "unchanged",
    ])
    expect(
      getStatements("Behavior change:\n\nThe Behavior change: x\nBehavior changes: x"),
    ).toEqual([])
  })
})

describe("scanBehavior()", () => {
  let dir: string
  const runGit = (...args: string[]): void => {
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir, stdio: "ignore" },
    )
  }
  const write = (name: string, text: string): void => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    writeFileSync(path.join(dir, name), text)
  }
  const getTest = (title: string, value: number): string =>
    `it("${title}", () => { expect(f()).toBe(${String(value)}) })\n`

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-behavior-"))
    runGit("init", "-q")
    runGit("config", "core.hooksPath", getEmptyHooksPath())
    write("test/a.test.ts", getTest("a", 1))
    write("test/b.test.ts", getTest("b", 1))
    write("src/a.ts", "expect(1).toBe(1)\n")
    write(".changeset/old.md", "Behavior change: long ago\n")
    runGit("add", "-A")
    runGit("commit", "-qm", "base")
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("says so when the clone does not hold the base branch", () => {
    expect(scanBehavior(dir, "main")).toEqual({ state: "no-base", base: "origin/main" })
  })

  it("compares committed, uncommitted and deleted tests, and reads only the branch's own changesets", () => {
    runGit("update-ref", "refs/remotes/origin/trunk", "HEAD")
    expect(scanBehavior(dir, "trunk")).toEqual({
      state: "compared",
      files: 0,
      lost: [],
      statements: [],
    })
    rmSync(path.join(dir, "test/b.test.ts"))
    runGit("add", "-A")
    runGit("commit", "-qm", "remove b")
    write("test/a.test.ts", getTest("a", 2))
    write("test/é new.spec.tsx", getTest("new", 9))
    write("src/a.ts", "expect(1).toBe(2)\n")
    write(".changeset/new.md", "Behavior unchanged: x\n")
    for (const name of [
      ".changeset/deep/not.md",
      "docs/.changeset/not.md",
      ".changeset/not.md.txt",
    ])
      write(name, "Behavior change: x\n")
    expect(scanBehavior(dir, "trunk")).toEqual({
      state: "compared",
      files: 3,
      lost: [
        { file: "test/a.test.ts", test: "a", expectation: "expect ( f ( ) ) . toBe ( 1 )" },
        { file: "test/b.test.ts", test: "b", expectation: "expect ( f ( ) ) . toBe ( 1 )" },
      ],
      statements: ["unchanged"],
    })
  })

  it("counts a test git no longer tracks once, and reads it from the disk", () => {
    runGit("update-ref", "refs/remotes/origin/main", "HEAD")
    runGit("rm", "-q", "--cached", "test/a.test.ts")
    expect(scanBehavior(dir, "main")).toMatchObject({ files: 1, lost: [] })
  })

  it("fails when git cannot list or show the files", () => {
    const run = vi.fn((_command: string, args: readonly string[]) =>
      args[0] === "merge-base"
        ? { status: 0, stdout: "abc\n" }
        : { status: 128, stdout: "", stderr: "fatal: no" },
    )
    // @ts-expect-error: the fake answers with the fields this script reads
    expect(() => scanBehavior(dir, "main", run)).toThrow(
      "`git diff` failed (exit 128), so the tests were not compared. Run it in the package folder and fix what it prints.\nfatal: no",
    )
    expect(run).toHaveBeenLastCalledWith(
      "git",
      ["diff", "--name-only", "--no-renames", "--relative", "-z", "abc"],
      { cwd: dir, encoding: "utf8", maxBuffer: Infinity },
    )
  })

  it("follows a test to another file", () => {
    runGit("update-ref", "refs/remotes/origin/main", "HEAD")
    rmSync(path.join(dir, "test/a.test.ts"))
    write("test/moved.test.ts", getTest("a", 1))
    expect(scanBehavior(dir, "main")).toMatchObject({ files: 2, lost: [] })
  })
})

describe("BehaviorChanges", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-behavior-check-"))
    mkdirSync(path.join(dir, ".changeset"))
    vi.spyOn(process, "cwd").mockReturnValue(dir)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })
  const judge = (value: object) =>
    createBehaviorChangesCheck().policy(makeContext(makeJsonResult({ ok: true, ...value })))
  const getLost = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      file: "a.test.ts",
      test: `t${String(i)}`,
      expectation: "x".repeat(200),
    }))
  const compare = (count: number, ...statements: string[]) =>
    judge({ state: "compared", files: 3, lost: getLost(count), statements })
  const release = (version: string | undefined, bump: string): void => {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version }))
    writeFileSync(path.join(dir, ".changeset", "a.md"), `---\n"p": ${bump}\n---\n\nx\n`)
  }

  it("runs its script and reads what it prints", async () => {
    const check = createBehaviorChangesCheck()
    expect(check.run).toEqual(["node", expect.stringMatching(/check-behavior-changes\.mjs$/u)])
    expect(check.output).toEqual({ format: "json" })
    const result = await check.policy(makeContext(makeResult({ stdout: "no" })))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toMatch(/^BehaviorChanges: output could not be parsed/u)
  })

  it("fails, and names its script, when the script did not finish", async () => {
    const stopped = makeContext(makeResult({ status: "timed_out" }))
    expect(await createBehaviorChangesCheck().policy(stopped)).toEqual({
      outcome: "fail",
      rationale: "check-behavior-changes did not run to completion (status: timed_out).",
    })
  })

  it("is a degradation when there was nothing to compare with", async () => {
    const { outcome, rationale } = await judge({ state: "no-base", base: "origin/main" })
    expect(outcome).toBe("warn")
    expect(rationale).toContain("environment:BehaviorChanges:no-base (no record)")
    expect(rationale).toMatch(
      /: this clone does not hold origin\/main, so no test was compared\. Run `git fetch origin`, or check out with `fetch-depth: 0` in CI\.$/u,
    )
  })

  it("passes when every expectation stands", async () => {
    expect(await compare(0)).toEqual({
      outcome: "pass",
      rationale:
        "BehaviorChanges: every expectation of the tests that existed still stands (3 changed test file(s)).",
    })
  })

  it("fails a change no changeset explains, and lists every expectation", async () => {
    const line = (i: number) => `- a.test.ts: t${String(i)}: ${"x".repeat(200)}`
    const lead = (count: number) =>
      `BehaviorChanges: ${String(count)} expectation(s) of existing tests are gone or changed, and no changeset of this branch says what that means. Add a line to one: "Behavior change: <what a user sees now>", or "Behavior unchanged: <why the tests changed>".`
    expect(await compare(1)).toEqual({ outcome: "fail", rationale: `${lead(1)}\n${line(0)}` })
    const lines = Array.from({ length: 22 }, (_, i) => line(i))
    expect((await compare(22)).rationale).toBe([lead(22), ...lines].join("\n"))
  })

  it("passes a change a changeset calls unchanged", async () => {
    expect(await compare(2, "unchanged")).toEqual({
      outcome: "pass",
      rationale:
        "BehaviorChanges: 2 expectation(s) of existing tests are gone or changed, and a changeset says why the behavior is unchanged.",
    })
  })

  it.each([
    ["0.3.0", "minor"],
    ["0.3.0", "major"],
    ["1.3.0", "major"],
    ["10.0.0", "major"],
  ])("passes a behavior change of %s with a %s bump", async (version, bump) => {
    release(version, bump)
    expect(await compare(1, "unchanged", "change")).toEqual({
      outcome: "pass",
      rationale: `BehaviorChanges: 1 expectation(s) of existing tests are gone or changed, and a changeset says what a user sees now, with a ${bump} bump.`,
    })
  })

  it.each([
    ["0.3.0", "patch", "minor"],
    ["1.3.0", "minor", "major"],
  ])("fails a behavior change of %s with a %s bump", async (version, bump, needed) => {
    release(version, bump)
    expect(await compare(1, "change")).toEqual({
      outcome: "fail",
      rationale: `BehaviorChanges: 1 expectation(s) of existing tests are gone or changed, and a changeset calls it a behavior change, but the changesets declare ${bump}. A behavior change breaks its users. Set the bump to ${needed} in the changeset.`,
    })
  })
})
