import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

import {
  comparePages,
  describeCheck,
  getDocParagraphs,
  listChecks,
  renderCheckPages,
} from "../scripts/documentation/check-pages.mjs"

// Small made-up packages, so each rule of the page writer shows in an exact result.
const ROOTS: string[] = []
function getRootWith(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "ipc-check-pages-exact-"))
  ROOTS.push(root)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}
afterAll(() => {
  for (const root of ROOTS) rmSync(root, { recursive: true, force: true })
})

const PARSING = {
  "checks/standard.ts": [
    'import { alphaCheck } from "./alpha.js"',
    'import { wrapWithTimeLimit } from "./time-limit.js"',
    'import { createNpmScriptCheck } from "./npm-script.js"',
    'import { gammaCheck } from "./gamma.js" // a comment after the import',
    '// import { deltaCheck } from "./delta.js"',
    "export function createStandardChecks(env: Env) {",
    "  return {",
    "    Alpha: wrapWithTimeLimit(alphaCheck(env)),",
    "    Beta: wrap(alphaCheck(env)),",
    "    Script: createNpmScriptCheck({",
    '      script: "docs:x",',
    "    }),",
    "    Gamma: gammaCheck(env),",
    "    Delta: deltaCheck(env),",
    "    Odd: (),",
    "     Five: alphaCheck(env),",
    "  }",
    "}",
    "",
  ].join("\n"),
  "checks/optional.ts": [
    'import { omegaCheck } from "./omega.js"',
    "export const OPTIONAL_CHECKS = {",
    '  Omega: { check: omegaCheck, about: "x" },',
    '   Nope: { check: omegaCheck, about: "y" },',
    "}",
    "",
  ].join("\n"),
}

describe("listChecks, exactly", () => {
  it("reads only whole import lines, skips the time limit wrapper and keeps only entries at four spaces", () => {
    expect(listChecks(getRootWith(PARSING))).toStrictEqual([
      { id: "Alpha", file: "alpha", optional: false, script: undefined },
      { id: "Beta", file: "alpha", optional: false, script: undefined },
      { id: "Script", file: "npm-script", optional: false, script: "docs:x" },
      { id: "Gamma", file: undefined, optional: false, script: undefined },
      { id: "Delta", file: undefined, optional: false, script: undefined },
      { id: "Odd", file: undefined, optional: false, script: undefined },
      { id: "Omega", file: "omega", optional: true, script: undefined },
    ])
  })

  it("lists only the optional checks when the standard file has no createStandardChecks function", () => {
    const root = getRootWith({
      ...PARSING,
      "checks/standard.ts": "  return {\n    Alpha: x,\n  }\n",
    })
    expect(listChecks(root)).toStrictEqual([
      { id: "Omega", file: "omega", optional: true, script: undefined },
    ])
  })
})

describe("getDocParagraphs, exactly", () => {
  it("strips an indented star and trailing spaces, and keeps the blank line of an indented fence in one paragraph", () => {
    const source = [
      "  /**",
      "   *",
      "   * First   ",
      "   * line.",
      "   *",
      "   *   ```sh",
      "   *   run",
      "   *",
      "   *   ```",
      "   *",
      "   */",
    ].join("\n")
    // An indented fence is not a block of its own: its lines join like prose, its blank line included.
    expect(getDocParagraphs(source)).toStrictEqual(["First line.", "  ```sh   run    ```"])
  })

  it("reads a comment that closes on its last line of text", () => {
    expect(getDocParagraphs("/** Decides x.\n *\n * Reads y. */")).toStrictEqual([
      " Decides x.",
      "Reads y.",
    ])
  })

  it("leaves a line with no leading star as it is", () => {
    expect(getDocParagraphs("/**\n * Decides,\n   continued 2 * 3 here.\n */")).toStrictEqual([
      "Decides,    continued 2 * 3 here.",
    ])
  })
})

const ALPHA_DOC = [
  "  /**",
  "   * `Alpha`:  decides alpha | beta.",
  "   *",
  "   * Reads the config:  `a.json`.",
  "   *",
  "   * Exceptions:   id alpha-1 in a record.",
  "   *",
  "   * Runs in CI only.",
  "   *",
  "   * Notes on when it Fails.",
  "   *",
  "   * Fails when x is wrong.  Passes when x is right. It also Passes with y.",
  "   *",
  "   * Fails again later.",
  "   *",
  "   * Notes say it Reads nothing else.",
  "   *",
  "   * Notes on Exceptions: none.",
  "   *",
  "   * Notes on what Runs in CI.",
  "   */",
  "export {}",
  "",
].join("\n")

const RENDERING = {
  "checks/standard.ts": [
    'import { alphaCheck } from "./alpha.js"',
    'import { createNpmScriptCheck } from "./npm-script.js"',
    'import { plainCheck } from "./plain.js"',
    'import { bareCheck } from "./bare.js"',
    "export function createStandardChecks(env: Env) {",
    "  return {",
    "    Alpha: alphaCheck(env),",
    '    Script: createNpmScriptCheck({ script: "docs:x" }),',
    "    Plain: plainCheck(env),",
    "    Bare: bareCheck(env),",
    "    Lint: lint,",
    "  }",
    "}",
    "",
  ].join("\n"),
  "checks/optional.ts": "export const OPTIONAL_CHECKS = {}\n",
  "checks/alpha.ts": ALPHA_DOC,
  "checks/npm-script.ts":
    "/**\n * Runs a script.\n *\n * Fails when the script exits non-zero.\n */\nexport {}\n",
  "checks/plain.ts": "/**\n *\n * Decides `x`: things.\n *\n */\nexport {}\n",
  "checks/bare.ts": "export {}\n",
  ".prettierrc.json": '{ "proseWrap": "always", "printWidth": 40 }\n',
}

function getDescribed(root: string, id: string): ReturnType<typeof describeCheck> {
  const check = listChecks(root).find((entry) => entry.id === id)
  return describeCheck(check as NonNullable<typeof check>, root)
}

describe("describeCheck, exactly", () => {
  it("files each paragraph by how it starts, and keeps the first failing paragraph", () => {
    expect(getDescribed(getRootWith(RENDERING), "Alpha")).toStrictEqual({
      summary: "Decides alpha | beta.",
      sections: {
        Reads: "`a.json`.",
        Exceptions: "Record id alpha-1 in a record.",
        "Runs where": "Runs in CI only.",
        "Fails when": "Fails when x is wrong. It also Passes with y.",
        "Passes when": "Passes when x is right.",
      },
      more: [
        "Notes on when it Fails.",
        "Fails again later.",
        "Notes say it Reads nothing else.",
        "Notes on Exceptions: none.",
        "Notes on what Runs in CI.",
      ],
    })
  })

  it("strips a leading name only at the start of the summary, and keeps no empty paragraph", () => {
    expect(getDescribed(getRootWith(RENDERING), "Plain")).toStrictEqual({
      summary: "Decides `x`: things.",
      sections: {},
      more: [],
    })
  })

  it("gives an empty summary to a check file with no doc comment", () => {
    expect(getDescribed(getRootWith(RENDERING), "Bare")).toStrictEqual({
      summary: "",
      sections: {},
      more: [],
    })
  })

  it("names the script and adds nothing after it when the script's check says nothing it reads", () => {
    expect(getDescribed(getRootWith(RENDERING), "Script")).toStrictEqual({
      summary: "Runs the package's own `npm run docs:x` script as a check.",
      sections: {
        Reads:
          "`docs:x` in the `scripts` of the package's `package.json`, and the script's exit code and output.",
        "Fails when": "Fails when the script exits non-zero.",
      },
      more: [],
    })
  })
})

describe("renderCheckPages and comparePages, exactly", () => {
  it("escapes a pipe in a summary in the index table and formats with the package's Prettier settings", async () => {
    const root = getRootWith(RENDERING)
    const pages = await renderCheckPages(root)
    const index = pages.get("docs/checks.md") ?? ""
    expect(index).toContain("Decides alpha \\| beta.")
    // printWidth 40 with proseWrap "always" breaks the opening sentence, which is longer than 40 characters.
    expect(pages.get("docs/checks/Alpha.md")).toContain("For a maintainer whose")
    expect(pages.get("docs/checks/Alpha.md")).not.toContain(
      "For a maintainer whose `contract` run reports `Alpha` and wants",
    )
  })

  it("reports every page missing and none orphaned when the package has no docs/checks folder", async () => {
    const root = getRootWith(RENDERING)
    const pages = await renderCheckPages(root)
    expect(comparePages(root, pages)).toStrictEqual({
      missing: [...pages.keys()],
      stale: [],
      orphans: [],
    })
  })
})
