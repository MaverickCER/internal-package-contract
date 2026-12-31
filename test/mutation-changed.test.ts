import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getImportsOf, run, getTargetsOf } from "../scripts/mutation/changed.mjs"
import { getEmptyHooksPath } from "./support.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-mutation-changed-"))
  getGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q", "-b", "main")
  getGit("config", "core.hooksPath", getEmptyHooksPath())
  getGit("config", "user.email", "t@example.test")
  getGit("config", "user.name", "t")
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const getGit = (...args: string[]): void => {
  spawnSync("git", args, { cwd: dir })
}
const put = (file: string, text = "export {}\n"): void => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  writeFileSync(path.join(dir, file), text)
}
const commit = (): void => {
  getGit("add", "-A")
  getGit("commit", "-q", "-m", "x")
}
const wrapWithIo = () => {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
  }
}

describe("getImportsOf", () => {
  it("lists the source files a test imports by a relative path, whatever the extension it names", () => {
    put("src/a.ts")
    put("src/b.tsx")
    put("src/c.mts")
    put("src/d.mjs")
    put("src/deep/e.ts")
    put("src/other.test.ts")
    put(
      "test/x.test.ts",
      [
        'import { a } from "../src/a.js"',
        'import b from "../src/b.js"',
        'import { c } from "../src/c.mjs"',
        'import { d } from "../src/d.mjs"',
        'const e = await import("../src/deep/e.js")',
        'import { t } from "../src/other.test.js"',
        'import { gone } from "../src/missing.js"',
        'import vitest from "vitest"',
        'import { local } from "./sibling.js"',
      ].join("\n"),
    )
    expect(getImportsOf(dir, "test/x.test.ts").sort()).toEqual([
      "src/a.ts",
      "src/b.tsx",
      "src/c.mts",
      "src/d.mjs",
      "src/deep/e.ts",
    ])
  })

  it("changes only the end of a name that ends in an extension it swaps", () => {
    put("src/x.js.ts")
    put("src/y.mjs.mts")
    put("src/z.js.tsx")
    put(
      "test/z.test.ts",
      'import "../src/x.js.js"\nimport "../src/y.mjs.mjs"\nimport "../src/z.js.js"\n',
    )
    expect(getImportsOf(dir, "test/z.test.ts").sort()).toEqual([
      "src/x.js.ts",
      "src/y.mjs.mts",
      "src/z.js.tsx",
    ])
  })

  it("does not take a file that is not a source file, or a test, for one", () => {
    put("src/data.json", "{}")
    put("src/notes.md", "x")
    put("src/helper.test.ts")
    put(
      "test/y.test.ts",
      'import "../src/data.json"\nimport "../src/notes.md"\nimport "../src/helper.test.ts"\n',
    )
    expect(getImportsOf(dir, "test/y.test.ts")).toEqual([])
  })
})

// Each test runs git several times: quick on a quiet machine, past 20 s under heavy load.
describe("getTargetsOf", { timeout: 180_000 }, () => {
  it("is the source files a change touches and those a touched test imports, once each, in order, and nothing deleted", () => {
    put("src/untouched.ts")
    put("src/edited.ts")
    put("src/removed.ts")
    put("src/imported.ts")
    put("test/old.test.ts", 'import "../src/untouched.js"\n')
    commit()
    put("src/edited.ts", "export const x = 1\n")
    rmSync(path.join(dir, "src/removed.ts"))
    put("src/new.ts")
    put(
      "test/old.test.ts",
      'import "../src/untouched.js"\nimport "../src/imported.js"\nimport "../src/edited.js"\n',
    )
    put("docs/readme.md", "# x\n")
    expect(getTargetsOf(dir, "main")).toEqual([
      "src/edited.ts",
      "src/imported.ts",
      "src/new.ts",
      "src/untouched.ts",
    ])
  })

  it("does not follow the imports of a source file, only of a test", () => {
    put("src/edited.ts", 'import "./dependency.js"\n')
    put("src/dependency.ts")
    commit()
    put("src/edited.ts", 'import "./dependency.js"\nexport const x = 1\n')
    expect(getTargetsOf(dir, "main")).toEqual(["src/edited.ts"])
  })

  it("is empty when nothing a mutant could be made of changed", () => {
    put("a.txt", "a")
    commit()
    put("docs/readme.md", "# x\n")
    put("package.json", "{}")
    expect(getTargetsOf(dir, "main")).toEqual([])
  })

  it("treats a file named like a test but outside a test folder as a test, and a test folder file as one too", () => {
    put("src/a.ts")
    commit()
    put("src/a.spec.ts", 'import "./a.js"\n')
    put("test/helper.ts", 'import "../src/a.js"\n')
    expect(getTargetsOf(dir, "main")).toEqual(["src/a.ts"])
  })
})

describe("run", () => {
  const getSeams = (
    status: number | null,
    patterns: string[] = ["src/**/*.ts", "!src/skip/**"],
  ) => {
    const calls: { args: string[]; cwd: string }[] = []
    return {
      calls,
      seams: {
        spawn: (args: string[], cwd: string) => {
          calls.push({ args, cwd })
          return status
        },
        mutatePatterns: () => Promise.resolve(patterns),
        baseOf: () => "main",
      },
    }
  }
  const report = (statuses: string[]): void =>
    put(
      "reports/mutation/mutation.json",
      JSON.stringify({
        files: { "src/a.ts": { mutants: statuses.map((status) => ({ status })) } },
      }),
    )

  it("mutates what changed, with the package's own exclusions, and says it is advice", async () => {
    put("src/a.ts")
    commit()
    put("src/a.ts", "export const x = 1\n")
    report(["Killed", "Killed", "Killed"])
    const { calls, seams: s } = getSeams(0)
    const { out, err, io } = wrapWithIo()
    expect(await run({ argv: [], cwd: dir, io, seams: s })).toBe(0)
    expect(calls).toEqual([{ args: ["--mutate", "src/a.ts,!src/skip/**"], cwd: dir }])
    expect(out.join("")).toBe(
      "\nMutation of 1 file(s) (src/a.ts): 3 killed, 0 not caught.\n" +
        "This is advice, not the gate: a full `Mutation` run, which tries every mutant in every file, is what says a change is finished.\n",
    )
    expect(err).toEqual([])
  })

  it("fails when a mutant was not caught, counting survivors, uncovered mutants and timeouts, and not the ones it ignored", async () => {
    put("src/a.ts")
    report(["Killed", "Survived", "NoCoverage", "Timeout", "Ignored", "CompileError"])
    const { seams: s } = getSeams(0)
    const { out, io } = wrapWithIo()
    expect(await run({ argv: ["src/a.ts"], cwd: dir, io, seams: s })).toBe(1)
    expect(out.join("")).toContain("1 killed, 3 not caught.")
  })

  it("fails when Stryker itself did not finish, whatever an old report says", async () => {
    put("src/a.ts")
    report(["Survived"])
    const { out, io } = wrapWithIo()
    expect(await run({ argv: ["src/a.ts"], cwd: dir, io, seams: getSeams(1).seams })).toBe(1)
    expect(out.join("")).toContain("0 killed, 0 not caught.")
    expect(await run({ argv: ["src/a.ts"], cwd: dir, io, seams: getSeams(null).seams })).toBe(1)
  })

  it("does not read a report that is not there, and passes when everything was caught", async () => {
    put("src/a.ts")
    const { out, io } = wrapWithIo()
    expect(await run({ argv: ["src/a.ts"], cwd: dir, io, seams: getSeams(0).seams })).toBe(0)
    expect(out.join("")).toContain("0 killed, 0 not caught.")
  })

  it("mutates exactly the files it is given, ignoring what changed", async () => {
    put("src/a.ts")
    put("src/b.ts")
    const { calls, seams: s } = getSeams(0)
    const { out, io } = wrapWithIo()
    await run({ argv: ["src/b.ts", "src/a.ts"], cwd: dir, io, seams: s })
    expect(calls[0]?.args).toEqual(["--mutate", "src/b.ts,src/a.ts,!src/skip/**"])
    expect(out.join("")).toContain("Mutation of 2 file(s) (src/b.ts, src/a.ts):")
  })

  it("measures against the base it is given", async () => {
    put("src/a.ts")
    commit()
    getGit("branch", "other")
    put("src/b.ts")
    commit()
    const { calls, seams: s } = getSeams(0)
    await run({ argv: ["--base", "other"], cwd: dir, io: wrapWithIo().io, seams: s })
    expect(calls[0]?.args).toEqual(["--mutate", "src/b.ts,!src/skip/**"])
  })

  it("says so, and runs nothing, when nothing changed that a mutant could be made of", async () => {
    put("a.txt", "a")
    commit()
    const { calls, seams: s } = getSeams(0)
    const { out, io } = wrapWithIo()
    expect(await run({ argv: [], cwd: dir, io, seams: s })).toBe(0)
    expect(out.join("")).toBe(
      "Nothing to mutate: no source file changed, and no changed test imports one.\n",
    )
    expect(calls).toEqual([])
  })

  it("refuses an option it does not know, a --base with no value, and a change with nothing to measure it against", async () => {
    const unknown = wrapWithIo()
    expect(
      await run({ argv: ["--nope"], cwd: dir, io: unknown.io, seams: getSeams(0).seams }),
    ).toBe(1)
    expect(unknown.err.join("")).toContain("mutation: unknown option --nope.")
    const missing = wrapWithIo()
    expect(
      await run({ argv: ["--base"], cwd: dir, io: missing.io, seams: getSeams(0).seams }),
    ).toBe(1)
    expect(missing.err.join("")).toContain("mutation: --base needs a value.")
    const none = wrapWithIo()
    expect(
      await run({
        argv: [],
        cwd: dir,
        io: none.io,
        seams: { ...getSeams(0).seams, baseOf: () => undefined },
      }),
    ).toBe(1)
    expect(none.err.join("")).toContain("nothing to measure a change against")
    const named = wrapWithIo()
    put("src/a.ts")
    expect(
      await run({
        argv: ["src/a.ts"],
        cwd: dir,
        io: named.io,
        seams: { ...getSeams(0).seams, baseOf: () => undefined },
      }),
    ).toBe(0)
  })
})
