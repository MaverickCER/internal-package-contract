import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { gzipSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  BUDGETS_PATH,
  BundleError,
  loadBudgets,
  measure,
  run,
} from "../scripts/package-tools/size.mjs"

// The bundler is a stand-in here, so its answer can take each form the measuring reads. test/package-tools.test.ts runs
// the real one.
const { build } = vi.hoisted(() => ({ build: vi.fn() }))
vi.mock("esbuild", () => ({ build }))

interface Output {
  readonly text: string
  readonly entryPoint?: string
  readonly inputs?: readonly string[]
  readonly imports?: readonly (readonly [path: string, kind: string])[]
}

let cwd = ""
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-size-exact-")))
})
afterEach(() => {
  build.mockReset()
  rmSync(cwd, { recursive: true, force: true })
})
const put = (file: string, text = "") => {
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
  writeFileSync(path.join(cwd, file), text)
}
const answer = (outputs: Record<string, Output>) => {
  build.mockResolvedValueOnce({
    outputFiles: Object.entries(outputs).map(([file, { text }]) => ({
      path: path.join(cwd, ".size-out", file),
      contents: Buffer.from(text),
    })),
    metafile: {
      outputs: Object.fromEntries(
        Object.entries(outputs).map(([file, { entryPoint, inputs = [], imports = [] }]) => [
          `.size-out/${file}`,
          {
            ...(entryPoint === undefined ? {} : { entryPoint }),
            inputs: Object.fromEntries(inputs.map((input) => [input, {}])),
            imports: imports.map(([target, kind]) =>
              target.endsWith(".js")
                ? { path: `.size-out/${target}`, kind }
                : { path: target, kind, external: true },
            ),
          },
        ]),
      ),
    },
  })
}
const getSize = (...texts: string[]) =>
  texts.reduce((sum, text) => sum + gzipSync(Buffer.from(text)).length, 0)
const makeBudget = (file: string, maxGzipBytes = 1000, label = file) => ({
  label,
  file,
  maxGzipBytes,
})
const call = async (...argv: string[]) => {
  const out: string[] = []
  const err: string[] = []
  const code = await run(argv, cwd, {
    writeOut: (text) => out.push(text),
    writeError: (text) => err.push(text),
  })
  return { code, out, err }
}
const putBudgets = (budgets: unknown) => {
  put(BUDGETS_PATH, `export default ${JSON.stringify(budgets)}\n`)
}

describe("the budgets", () => {
  it("refuses an entry that does not name a label, a file and a whole number of bytes", async () => {
    const good = makeBudget("a.js", 1)
    for (const [index, bad] of [
      null,
      "a.js",
      { ...good, label: 5 },
      { ...good, label: "" },
      { ...good, file: 5 },
      { ...good, file: "" },
      { ...good, maxGzipBytes: 0 },
      { ...good, maxGzipBytes: 1.5 },
      { ...good, maxGzipBytes: "1" },
    ].entries()) {
      // A module is read once per path, so each list has a folder of its own.
      const folder = `case-${String(index)}`
      put(`${folder}/${BUDGETS_PATH}`, `export default ${JSON.stringify([good, bad])}\n`)
      await expect(loadBudgets(path.join(cwd, folder))).rejects.toThrow(
        new Error(
          "ci/size-budgets.mjs entry 2 must be { label, file, maxGzipBytes }: label and file non-empty strings, maxGzipBytes a whole number of bytes above 0. Fix that entry.",
        ),
      )
    }
    putBudgets([good])
    expect(await loadBudgets(cwd)).toEqual([good])
  })
})

describe("the bundle", () => {
  it("is asked for as an app's production build makes it, and prints nothing itself", async () => {
    put("dist/a.js")
    answer({})
    await measure(cwd, [makeBudget("dist/a.js")])
    expect(build.mock.calls).toEqual([
      [
        {
          entryPoints: ["dist/a.js"],
          absWorkingDir: cwd,
          outdir: path.join(cwd, ".size-out"),
          outbase: cwd,
          bundle: true,
          format: "esm",
          splitting: true,
          platform: "neutral",
          packages: "external",
          treeShaking: true,
          minify: true,
          metafile: true,
          write: false,
          logLevel: "silent",
        },
      ],
    ])
  })

  it("is counted by what loads at once and what loads later, each file once", async () => {
    put("dist/a.js")
    const texts = {
      shared: "shared",
      entry: "entry!",
      later: "later on",
      deep: "deep down",
      last: "last of all",
    }
    answer({
      "shared.js": {
        text: texts.shared,
        inputs: ["src/shared"],
        imports: [["dist/a.js", "import-statement"]],
      },
      "unused.js": { text: "never reached", entryPoint: "dist/other.js", inputs: ["src/unused"] },
      "dist/a.js": {
        text: texts.entry,
        entryPoint: "./dist/a.js",
        inputs: ["src/a", "src/b"],
        imports: [
          ["shared.js", "import-statement"],
          ["react", "import-statement"],
          ["shared.js", "dynamic-import"],
          ["later.js", "dynamic-import"],
          ["unused.js", "url-token"],
          ["vue", "dynamic-import"],
        ],
      },
      "later.js": {
        text: texts.later,
        inputs: ["src/later"],
        imports: [
          ["deep.js", "require-call"],
          ["dist/a.js", "import-statement"],
        ],
      },
      "deep.js": {
        text: texts.deep,
        inputs: ["src/deep", "src/later"],
        imports: [["last.js", "dynamic-import"]],
      },
      "last.js": { text: texts.last, inputs: ["src/last"] },
    })
    expect(
      await measure(cwd, [makeBudget("dist/a.js", 9, "A"), makeBudget("dist/gone.js", 8)]),
    ).toEqual([
      {
        label: "A",
        file: "dist/a.js",
        gzipBytes: getSize(texts.entry, texts.shared),
        files: 3,
        lazyGzipBytes: getSize(texts.later, texts.deep, texts.last),
        lazyFiles: 3,
        maxGzipBytes: 9,
      },
      {
        label: "dist/gone.js",
        file: "dist/gone.js",
        gzipBytes: null,
        files: 0,
        lazyGzipBytes: 0,
        lazyFiles: 0,
        maxGzipBytes: 8,
      },
    ])
  })

  it("has no size when the bundler names no output for the entry", async () => {
    put("dist/a.js")
    answer({ "b.js": { text: "b", entryPoint: "dist/b.js" }, "c.js": { text: "c" } })
    const [entry] = await measure(cwd, [makeBudget("dist/a.js")])
    expect(entry?.gzipBytes).toBeNull()
  })

  it("names each file the bundler cannot read, with its reason", async () => {
    put("dist/a.js")
    put("dist/b.js")
    build.mockRejectedValueOnce({
      errors: [
        { text: "No such file", location: { file: "dist/chunk.js" } },
        { text: "Not known", location: null },
        { text: "Nor this" },
      ],
    })
    build.mockRejectedValueOnce(new Error("The service was stopped"))
    const problems = [
      "dist/chunk.js: No such file. Fix this import, then build the package again.",
      "dist/a.js: Not known. Fix this import, then build the package again.",
      "dist/a.js: Nor this. Fix this import, then build the package again.",
      "dist/b.js: Error: The service was stopped. Fix this import, then build the package again.",
    ]
    const error: unknown = await measure(cwd, [
      makeBudget("dist/a.js"),
      makeBudget("dist/b.js"),
    ]).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(BundleError)
    expect(error).toMatchObject({ problems, message: problems.join("\n") })
  })
})

describe("the command", () => {
  it("prints the files and what loads later in the right number", async () => {
    put("dist/a.js")
    put("dist/long.js")
    putBudgets([makeBudget("dist/a.js", 1000, "A"), makeBudget("dist/long.js", 1, "Long")])
    answer({
      "dist/a.js": {
        text: "a",
        entryPoint: "dist/a.js",
        inputs: ["src/a"],
        imports: [["later.js", "dynamic-import"]],
      },
      "later.js": { text: "l", inputs: ["src/later"] },
    })
    answer({
      "dist/long.js": {
        text: "a",
        entryPoint: "dist/long.js",
        inputs: ["src/a", "src/b"],
        imports: [["later.js", "dynamic-import"]],
      },
      "later.js": { text: "l", inputs: ["src/later", "src/more"] },
    })
    const size = String(getSize("a"))
    expect(await call()).toEqual({
      code: 1,
      out: [
        `[size] A    dist/a.js    gzip=${size}B with 1 file (budget 1000B) OK; ${size}B more in 1 file loaded later through import()\n`,
        `[size] Long dist/long.js gzip=${size}B with 2 files (budget 1B) OVER BUDGET; ${size}B more in 2 files loaded later through import()\n`,
      ],
      err: [
        "\n[size] One or more entry points exceeded their gzip budget. Make the entry smaller, or raise its maxGzipBytes in ci/size-budgets.mjs and give the reason in a comment beside it.\n",
      ],
    })
  })

  it("lists what the bundler could not read, one to a line", async () => {
    put("dist/a.js")
    putBudgets([makeBudget("dist/a.js")])
    build.mockRejectedValueOnce({ errors: [{ text: "One" }, { text: "Two" }] })
    expect(await call()).toEqual({
      code: 1,
      out: [],
      err: [
        "[size] The built files cannot be bundled as an app would bundle them, so their size is unknown:\n- dist/a.js: One. Fix this import, then build the package again.\n- dist/a.js: Two. Fix this import, then build the package again.\nBuild the package again. If the build is current, fix the import named above. Then run this check.\n",
      ],
    })
  })

  it("does not hide a failure of its own as one of the build", async () => {
    put("dist/a.js")
    putBudgets([makeBudget("dist/a.js")])
    build.mockResolvedValueOnce({})
    await expect(call()).rejects.toThrow(/reading 'outputs'/)
  })
})
