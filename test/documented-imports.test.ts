// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createDocumentedImportsCheck } from "../checks/documented-imports.js"
import { scanDocumentedImports } from "../scripts/check-documented-imports.mjs"
import {
  getDocCommentLines,
  getDocumentedImportProblems,
  getFencedLines,
  getFenceBlocks,
  importProblem,
  matchExport,
  ownImports,
  readMode,
} from "../scripts/documented-imports.mjs"
import { getEmptyHooksPath, makeContext, makeJsonResult, makeResult } from "./support.js"

const NAME = "@acme/kit"
const EXPORTS = {
  ".": { import: "./i.mjs", require: "./r.cjs" },
  "./a": "./a.mjs",
  "./feat/*": "./feat/*.mjs",
  "./feat/internal/*": null,
  "./only-import": { import: "./oi.mjs" },
  "./only-require": { require: "./or.cjs" },
  "./nested": { node: { import: "./n.mjs", default: "./n.mjs" } },
  "./tie/*": "./tie/gone/*.mjs",
  "./tie/*.js": "./a.mjs",
  "./list": ["./a.mjs"],
  "./two/*/*": "./a.mjs",
}

describe("ownImports", () => {
  it("reads every form, in any quote style, and only the package's own name", () => {
    const line = [
      `import { a } from "${NAME}/a"`,
      `import type { T } from '${NAME}'`,
      `export * from \`${NAME}/feat/x\``,
      `export { b } from "${NAME}/b"`,
      `import "${NAME}/side"`,
      `await import("${NAME}/dyn")`,
      `require( '${NAME}/req' )`,
      `import x from "${NAME}-other/a"`,
      `import y from "other"`,
    ].join("; ")
    expect(ownImports(line, NAME)).toEqual([
      { specifier: `${NAME}/a`, form: "import" },
      { specifier: NAME, form: "import" },
      { specifier: `${NAME}/feat/x`, form: "import" },
      { specifier: `${NAME}/b`, form: "import" },
      { specifier: `${NAME}/side`, form: "import" },
      { specifier: `${NAME}/dyn`, form: "import" },
      { specifier: `${NAME}/req`, form: "require" },
    ])
  })

  it("leaves out a placeholder in angle brackets, and still reads a lone bracket", () => {
    expect(
      ownImports(`import { x } from "${NAME}/<subpath>"; import "${NAME}/a/<name>"`, NAME),
    ).toEqual([])
    expect(ownImports(`import "${NAME}/a<b"; import "${NAME}/a>b"`, NAME)).toEqual([
      { specifier: `${NAME}/a<b`, form: "import" },
      { specifier: `${NAME}/a>b`, form: "import" },
    ])
  })
})

describe("the lines read", () => {
  it("takes doc comment lines, single-line ones included, and nothing else", () => {
    const text = [
      "const a = 1 // from 'x'",
      "/**",
      " * x",
      " */",
      "code()",
      "/** one */",
      "/* plain */",
    ].join("\n")
    expect([...getDocCommentLines(text)]).toEqual([2, 3, 4, 6])
  })

  it("stays inside a comment that opens on the line where another ends", () => {
    const text = ["/** a", " */ /** b", "c", "*/", "d"].join("\n")
    expect([...getDocCommentLines(text)]).toEqual([1, 2])
    expect([...getDocCommentLines(["*/ /** b", "c", "*/", "d"].join("\n"))]).toEqual([1, 2, 3])
  })

  it("does not close a fence at a marker with text after it", () => {
    const text = ["```", "a", "```js", "b", "```", "after"].join("\n")
    expect([...getFencedLines(text)]).toEqual([2, 3, 4])
  })

  it("opens a fence only at three marks or more, indented by up to three spaces", () => {
    const getOpens = (...lines: string[]) =>
      getFenceBlocks(lines.join("\n")).map(({ open, before }) => ({ open, before }))
    expect(getOpens("``", "~~", "a ```", "   ~~~ts before")).toEqual([{ open: 4, before: true }])
    expect(getOpens("```ts notbefore")).toEqual([{ open: 1, before: false }])
  })

  it("takes the lines inside a fence, closed only by the same marker at least as long", () => {
    const text = [
      "text",
      "```ts",
      "a",
      "~~~",
      "b",
      "```",
      "after",
      "````",
      "c",
      "```",
      "d",
      "````",
    ].join("\n")
    expect([...getFencedLines(text)]).toEqual([3, 4, 5, 9, 10, 11])
  })

  it.each([
    ["src/a.ts", "doc-comments"],
    ["bin/x.mjs", "doc-comments"],
    ["src/types.d.ts", undefined],
    ["src/types.d.mts", undefined],
    ["src/view.tsx", "doc-comments"],
    ["src/view.jsx", "doc-comments"],
    ["src/view.d.tsx", "doc-comments"],
    ["README.md", "all"],
    ["docs/guide.md", "all"],
    [".changeset/new-thing.md", "all"],
    [".changeset/README.md", undefined],
    ["CHANGELOG.md", undefined],
    ["packages/x/CHANGELOG.md", undefined],
    ["MIGRATING.md", "fences"],
    ["specs/adr/0001-x.md", "fences"],
    ["specs/decisions/0002-y.md", "fences"],
    ["test/fixtures/a/README.md", undefined],
    ["node_modules/x/README.md", undefined],
    ["dist/index.js", undefined],
    ["image.png", undefined],
  ])("reads %s as %s", (file, mode) => {
    expect(readMode(file)).toBe(mode)
  })
})

describe("importProblem", () => {
  const getProblem = (specifier: string, form: "import" | "require", ...given: [unknown?]) =>
    importProblem({
      name: NAME,
      exports: given.length === 0 ? EXPORTS : given[0],
      file: "README.md",
      line: 7,
      specifier,
      form,
    })

  it("names the file, the line and the missing key, with the fix", () => {
    expect(getProblem(`${NAME}/missing`, "import")).toBe(
      `README.md:7: imports "${NAME}/missing", but package.json "exports" has no "./missing". Add the export, or change the import to one the package exports.`,
    )
  })

  it("names the missing condition", () => {
    expect(getProblem(`${NAME}/only-import`, "require")).toBe(
      `README.md:7: requires "${NAME}/only-import", but package.json "exports" "./only-import" has no "require" or "default" condition. Add one, or change the import to one the package exports.`,
    )
  })

  it("reads a string exports, and no exports at all, as the bare name alone", () => {
    expect(getProblem(NAME, "require", "./index.js")).toBeUndefined()
    expect(getProblem(`${NAME}/a`, "import", "./index.js")).toContain('has no "./a"')
    expect(getProblem(NAME, "import", undefined)).toBeUndefined()
    expect(getProblem(`${NAME}/a`, "import", undefined)).toContain('has no "./a"')
    expect(getProblem(NAME, "import", { import: "./i.mjs" })).toBeUndefined()
  })
})

describe("a target of each shape", () => {
  const getProblem = (target: unknown, form: "import" | "require" = "import") =>
    importProblem({
      name: NAME,
      exports: { ".": target },
      file: "f.md",
      line: 1,
      specifier: NAME,
      form,
    })

  it("serves a list when one element does", () => {
    expect(getProblem([null, "./a.mjs"])).toBeUndefined()
    expect(getProblem([{ require: "./a.cjs" }])).toContain('has no "import"')
    expect(getProblem([])).toContain('has no "import"')
  })

  it("serves nothing for null, whether it is the target or a condition's", () => {
    expect(getProblem(null)).toBe(
      `f.md:1: imports "${NAME}", but package.json "exports" has no ".". Add the export, or change the import to one the package exports.`,
    )
    expect(getProblem({ import: null })).toBe(
      `f.md:1: imports "${NAME}", but package.json "exports" "." has no "import" or "default" condition. Add one, or change the import to one the package exports.`,
    )
    expect(getProblem({ node: null })).toContain('has no "import"')
  })
})

describe("matchExport", () => {
  it("reads anything but a map of subpaths as the bare name alone", () => {
    for (const exports of [undefined, null, "./a.js", ["./a.js"], {}, { import: "./a.js" }])
      expect(matchExport(exports, "."), JSON.stringify(exports)).toEqual({
        key: ".",
        target: exports,
      })
    expect(matchExport({ "./x": "./x.js", import: "./a.js" }, "./x")).toBeUndefined()
  })

  it("prefers an exact key, then the longest prefix, then the longest key, in any order", () => {
    const entries = [
      ["./a/*", 1],
      ["./a/b/*", 2],
      ["./a/b/*.js", 3],
      ["./a/b/c.js", 4],
    ] as const
    for (const given of [entries, [...entries].reverse()]) {
      const exports = Object.fromEntries(given)
      const getTarget = (subpath: string) => matchExport(exports, subpath)?.target
      expect(getTarget("./a/b/c.js")).toBe(4)
      expect(getTarget("./a/b/d.js")).toBe(3)
      expect(getTarget("./a/b/d.css")).toBe(2)
      expect(getTarget("./a/x")).toBe(1)
    }
  })

  it("needs something where the star is, and one star only", () => {
    expect(matchExport({ "./ab*b": 1 }, "./ab")).toBeUndefined()
    expect(matchExport({ "./a*": 1 }, "./a")).toBeUndefined()
    expect(matchExport({ "./*x*": 1, "./**": 1 }, "./axb")).toBeUndefined()
    expect(matchExport({ "./a": 1 }, "./ab")).toBeUndefined()
  })
})

describe("importProblem agrees with Node's own resolution", () => {
  let dir: string
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-documented-imports-node-"))
    const pkg = path.join(dir, "node_modules", "@acme", "kit")
    mkdirSync(path.join(pkg, "feat", "internal"), { recursive: true })
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: NAME, exports: EXPORTS }))
    for (const file of [
      "i.mjs",
      "r.cjs",
      "a.mjs",
      "feat/x.mjs",
      "feat/internal/y.mjs",
      "oi.mjs",
      "or.cjs",
      "n.mjs",
    ])
      writeFileSync(path.join(pkg, file), "")
  })
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const getNodeResolves = (specifier: string, form: "import" | "require"): boolean => {
    const code =
      form === "require"
        ? `require.resolve(${JSON.stringify(specifier)})`
        : `console.log(import.meta.resolve(${JSON.stringify(specifier)}))`
    const run = spawnSync(
      process.execPath,
      [...(form === "import" ? ["--input-type=module"] : []), "-e", code],
      {
        cwd: dir,
        encoding: "utf8",
      },
    )
    return run.status === 0
  }

  it.each(
    [
      "",
      "/a",
      "/feat/x",
      "/feat/internal/y",
      "/missing",
      "/only-import",
      "/only-require",
      "/nested",
      "/tie/x.js",
      "/list",
      "/two/x/y",
      "/feat/",
    ].flatMap((sub) =>
      (["import", "require"] as const).map((form) => [`${NAME}${sub}`, form] as const),
    ),
  )("%s as %s", (specifier, form) => {
    const ours =
      importProblem({ name: NAME, exports: EXPORTS, file: "f", line: 1, specifier, form }) ===
      undefined
    expect(ours).toBe(getNodeResolves(specifier, form))
  })
})

describe("getDocumentedImportProblems", () => {
  const manifest = { name: NAME, exports: EXPORTS }

  it("passes a package with no name and a private one, naming why", () => {
    expect(getDocumentedImportProblems({ manifest: {}, files: [] })).toEqual({
      state: "exempt",
      reason: "package.json has no name, so no import names this package",
    })
    expect(getDocumentedImportProblems({ manifest: { name: "" }, files: [] }).state).toBe("exempt")
    expect(
      getDocumentedImportProblems({ manifest: { name: NAME, private: true }, files: [] }),
    ).toEqual({
      state: "exempt",
      reason: "this package is private, so no reader installs it by name",
    })
  })

  it("reads doc comments in code, all of a document, and only the fences of MIGRATING.md", () => {
    const result = getDocumentedImportProblems({
      manifest,
      files: [
        {
          file: "src/a.ts",
          text: `import { x } from "${NAME}/gone1"\n/**\n * import { y } from "${NAME}/gone2"\n */`,
        },
        {
          file: "README.md",
          text: `Use \`import { a } from "${NAME}/gone3"\`.\n\`\`\`ts\nimport "${NAME}/a"\n\`\`\``,
        },
        {
          file: "MIGRATING.md",
          text: `Was \`from "${NAME}/old"\`.\n\`\`\`ts\nimport { b } from "${NAME}/gone4"\n\`\`\``,
        },
        { file: "CHANGELOG.md", text: `from "${NAME}/gone5"` },
      ],
    })
    expect(result).toEqual({
      state: "checked",
      files: 3,
      imports: 4,
      problems: [
        expect.stringMatching(/^src\/a\.ts:3: imports "@acme\/kit\/gone2"/u),
        expect.stringMatching(/^README\.md:1: imports "@acme\/kit\/gone3"/u),
        expect.stringMatching(/^MIGRATING\.md:3: imports "@acme\/kit\/gone4"/u),
      ],
    })
  })

  it("skips a `before` fence in MIGRATING.md and an ADR: it shows the code being migrated from", () => {
    const getBefore = (info: string) =>
      [`\`\`\`${info}`, `import { old } from "${NAME}/gone"`, "```"].join("\n")
    const result = getDocumentedImportProblems({
      manifest,
      files: [
        { file: "MIGRATING.md", text: `${getBefore("ts before")}\n\n${getBefore("ts")}` },
        { file: "specs/adr/0001-x.md", text: getBefore("js before") },
        { file: "docs/decisions/0002-y.md", text: getBefore("before") },
      ],
    })
    expect(result).toEqual({
      state: "checked",
      files: 3,
      imports: 1,
      problems: [expect.stringMatching(/^MIGRATING\.md:6: imports "@acme\/kit\/gone"/u)],
    })
  })

  it("fails a `before` fence anywhere else, and still checks the imports inside it", () => {
    const text = ["# Use", "", "~~~ts before", `import { old } from "${NAME}/gone"`, "~~~"].join(
      "\n",
    )
    const result = getDocumentedImportProblems({ manifest, files: [{ file: "README.md", text }] })
    expect(result).toEqual({
      state: "checked",
      files: 1,
      imports: 1,
      problems: [
        'README.md:3: a "before" fence shows code from an earlier version, which only MIGRATING.md and an ADR show. Move the block there, or take "before" out of the fence\'s info string.',
        expect.stringMatching(/^README\.md:4: imports "@acme\/kit\/gone"/u),
      ],
    })
  })

  it("reads `before` as a whole word of the info string only", () => {
    const text = ["```beforehand", `import { x } from "${NAME}/gone"`, "```"].join("\n")
    const result = getDocumentedImportProblems({
      manifest,
      files: [{ file: "MIGRATING.md", text }],
    })
    expect(result.state === "checked" ? result.problems : []).toHaveLength(1)
  })
})

describe("DocumentedImports", () => {
  let dir: string
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-documented-imports-"))
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: NAME, exports: EXPORTS }))
    writeFileSync(
      path.join(dir, "README.md"),
      `\`\`\`ts\nimport { a } from "${NAME}/a"\nimport { z } from "${NAME}/zz"\n\`\`\`\n`,
    )
    writeFileSync(path.join(dir, "untracked.md"), `import "${NAME}/never-read"\n`)
    spawnSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], { cwd: dir })
    spawnSync("git", ["add", "package.json", "README.md"], { cwd: dir })
  })
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it("scans the tracked files and fails each import that does not resolve", async () => {
    const scanned = scanDocumentedImports(dir)
    expect(scanned).toMatchObject({ ok: true, state: "checked", files: 1, imports: 2 })
    const result = await createDocumentedImportsCheck().policy(makeContext(makeJsonResult(scanned)))
    expect(result).toEqual({
      outcome: "fail",
      rationale: `DocumentedImports: 1 documented import(s) do not resolve. Fix each:\n- README.md:3: imports "${NAME}/zz", but package.json "exports" has no "./zz". Add the export, or change the import to one the package exports.`,
    })
  })

  it("runs its script with node, reads its JSON, and fails by its name when the script does not finish", async () => {
    const check = createDocumentedImportsCheck()
    expect(check.run).toEqual([
      "node",
      path.resolve(import.meta.dirname, "..", "scripts", "check-documented-imports.mjs"),
    ])
    expect(check.output).toEqual({ format: "json" })
    expect(await check.policy(makeContext(makeResult({ status: "timed_out" })))).toEqual({
      outcome: "fail",
      rationale: "check-documented-imports did not run to completion (status: timed_out).",
    })
    const garbage = await check.policy(makeContext(makeResult({ stdout: "oops" })))
    expect(garbage.rationale).toMatch(/^DocumentedImports: output could not be parsed as JSON\./u)
  })

  it("passes an exempt package, saying why", async () => {
    expect(
      await createDocumentedImportsCheck().policy(
        makeContext(makeJsonResult({ ok: true, state: "exempt", reason: "it is private" })),
      ),
    ).toEqual({ outcome: "pass", rationale: "DocumentedImports: it is private." })
  })

  it("passes when every import resolves, saying how many it read", async () => {
    const result = await createDocumentedImportsCheck().policy(
      makeContext(
        makeJsonResult({ ok: true, state: "checked", files: 4, imports: 9, problems: [] }),
      ),
    )
    expect(result.rationale).toBe(
      'DocumentedImports: all 9 documented import(s) of this package, across 4 file(s), resolve through package.json "exports".',
    )
  })

  it("fails outside a git tree, and on a package.json that is not JSON, with the next step", async () => {
    const bare = mkdtempSync(path.join(tmpdir(), "ipc-documented-imports-bare-"))
    try {
      writeFileSync(path.join(bare, "package.json"), "{")
      expect(scanDocumentedImports(bare)).toMatchObject({
        ok: false,
        error: expect.stringContaining("package.json could not be read as JSON"),
      })
      writeFileSync(path.join(bare, "package.json"), "{}")
      const outside = scanDocumentedImports(bare)
      expect(outside).toMatchObject({
        ok: false,
        error: expect.stringContaining("so it runs inside the package's git working tree"),
      })
      const result = await createDocumentedImportsCheck().policy(
        makeContext(makeJsonResult(outside)),
      )
      expect(result.outcome).toBe("fail")
      expect(result.rationale).toMatch(/Fix that, then run the check again\.$/u)
    } finally {
      rmSync(bare, { recursive: true, force: true })
    }
  })
})
