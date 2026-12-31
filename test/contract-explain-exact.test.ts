import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { checkDocs, run } from "../scripts/contract-explain.mjs"

// What `--explain` reads out of a doc comment, on a `checks/` folder made for it.

const FILES: Record<string, string> = {
  "alpha.ts": [
    "// SPDX-License-Identifier: MIT",
    "  // An indented line.",
    "",
    "/**",
    " * `Alpha`: the first",
    " *   line, and more.",
    " *",
    " * Reads: a * b,   ",
    "a line with no star * here.",
    " *",
    " *",
    " * Fails on x.",
    " *",
    " * Fails on y.",
    " * Reads is not an opener here.",
    " */",
    "export const A = 1",
  ].join("\n"),
  "group.ts": "/** Shared helpers of `Zed`, `Beta` and `Own`. */\n",
  "late.ts": "const code = 1\n/** `Late`: after code. */\n",
  "none.ts": "export {}\n",
  "notes.md": "/** `Notes`: not a check. */\n",
  "second.ts": "/** Also mentions `Beta`. */\n",
  "zed.ts": "/** `Zed`: its own file. */\n",
}
const ALPHA =
  "`Alpha`: the first\n  line, and more.\n\nReads: a * b,\na line with no star * here.\n\n\nFails on x.\n\nFails on y.\nReads is not an opener here."
const NAMES = ["Alpha", "Beta", "Own", "Zed"]

let root: string
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "ipc-explain-"))
  mkdirSync(path.join(root, "checks"))
  for (const [name, text] of Object.entries(FILES))
    writeFileSync(path.join(root, "checks", name), text)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const explain = (...argv: string[]) => {
  let out = ""
  let err = ""
  const code = run(argv, root, {
    writeOut: (text) => {
      out += text
    },
    writeError: (text) => {
      err += text
    },
  })
  return { code, out, err }
}

describe("checkDocs()", () => {
  it("takes the check a file opens with, else each name its first paragraph lists, from .ts files only", () => {
    const docs = checkDocs(path.join(root, "checks"))
    expect(Object.fromEntries([...docs].map(([name, { file }]) => [name, file]))).toEqual({
      Alpha: "checks/alpha.ts",
      Beta: "checks/group.ts",
      Own: "checks/group.ts",
      Zed: "checks/zed.ts",
    })
  })
})

describe("run()", () => {
  it("prints the comment without its markers", () => {
    expect(explain("--explain", "Alpha")).toEqual({
      code: 0,
      out: `Alpha (checks/alpha.ts)\n\n${ALPHA}\n`,
      err: "",
    })
  })

  it("prints JSON with the first paragraph of each kind, on one line", () => {
    const { code, out } = explain("--json", "--explain=Alpha")
    expect(code).toBe(0)
    expect(JSON.parse(out)).toEqual({
      ok: true,
      check: "Alpha",
      file: "checks/alpha.ts",
      summary: "`Alpha`: the first line, and more.",
      sections: {
        reads: "Reads: a * b, a line with no star * here.",
        failsWhen: "Fails on x.",
      },
      comment: ALPHA,
    })
  })

  it("asks for a name when there is none, whatever stands in its place", () => {
    const error =
      "--explain needs a check name. Run `internal-package-contract --explain <Check>` with one of these."
    for (const argv of [["--explain"], ["--explain="], ["--explain", "--quiet"], ["--explain", ""]])
      expect(explain(...argv), argv.join(" ")).toEqual({
        code: 1,
        out: "",
        err: `internal-package-contract: ${error} Closest: Own, Zed, Beta.\n`,
      })
    const { code, out } = explain("--explain", "--json")
    expect(code).toBe(1)
    expect(JSON.parse(out)).toEqual({
      ok: false,
      error,
      closest: ["Own", "Zed", "Beta"],
      checks: NAMES,
    })
  })

  it("names the closest checks to one it does not know", () => {
    expect(explain("--explain", "Bet").err).toMatch(
      /^internal-package-contract: "Bet" is not a check with a doc comment\. Run `internal-package-contract --explain <Check>` with a closer name\. Closest: Beta, /u,
    )
  })
})
