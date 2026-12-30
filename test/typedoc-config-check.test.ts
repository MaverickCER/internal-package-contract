import { spawnSync } from "node:child_process"
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createTypedocConfigCheck } from "../checks/typedoc-config.js"
// Imported here, not inside a test: a constant is then checked by every test that reads it.
import { MARKDOWN_OPTIONS } from "../config/typedoc-chain.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const SCRIPT = path.join(REPO_ROOT, "scripts", "check-typedoc-config.mjs")
const A11Y = "@maverickcer/internal-package-contract/config/typedoc-a11y-search-label"
const LAND = "@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks"
const LEGAL = "@maverickcer/internal-package-contract/config/typedoc-legal-notice"
const BUNDLED = '{ "extends": ["@maverickcer/internal-package-contract/config/typedoc"] }'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-typedoc-config-"))
  mkdirSync(path.join(dir, "node_modules", "@maverickcer"), { recursive: true })
  // The consumer's installed copy of this package, so `extends` and plugin names resolve as they do in a package.
  symlinkSync(
    REPO_ROOT,
    path.join(dir, "node_modules", "@maverickcer", "internal-package-contract"),
    "dir",
  )
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "0.1.0" }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const run = () => {
  const out = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8" })
  expect(out.status, out.stderr).toBe(0)
  return JSON.parse(out.stdout) as { ok: boolean; state: string; problems?: string[] }
}

describe("check-typedoc-config (script)", { timeout: 180_000 }, () => {
  it("is absent when the package has no TypeDoc configuration", () => {
    expect(run()).toEqual({ ok: true, state: "absent" })
  })

  it("passes a typedoc.json that extends the bundled one and sets no list of its own", () => {
    write(
      "typedoc.json",
      JSON.stringify({
        extends: ["@maverickcer/internal-package-contract/config/typedoc"],
        entryPoints: ["src/index.ts"],
      }),
    )
    expect(run()).toEqual({
      ok: true,
      state: "current",
      file: "typedoc.json",
      files: ["typedoc.json"],
    })
  })

  it("bundles excludeInternal, so the API site and report leave out exports tagged @internal", () => {
    const bundled = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "config", "typedoc.json"), "utf8"),
    ) as Record<string, unknown>
    expect(bundled["excludeInternal"]).toBe(true)
    expect(MARKDOWN_OPTIONS.excludeInternal).toBe(true)
  })

  it("fails a configuration that turns excludeInternal off, naming the file", () => {
    write(
      "typedoc.json",
      JSON.stringify({
        extends: ["@maverickcer/internal-package-contract/config/typedoc"],
        excludeInternal: false,
      }),
    )
    expect(run().problems).toEqual([
      'typedoc.json: sets "excludeInternal" to false, so the API site and report publish every export tagged @internal, as imports a build with stripInternal leaves out of the types. Remove it to keep the bundled true.',
    ])
  })

  it("fails a configuration whose chain never sets excludeInternal", () => {
    write(
      "typedoc.json",
      JSON.stringify({
        plugin: [A11Y, LAND, LEGAL],
        blockTags: JSON.parse(readFileSync(path.join(REPO_ROOT, "config", "typedoc.json"), "utf8"))
          .blockTags as string[],
      }),
    )
    expect(run().problems).toEqual([
      'typedoc.json: does not set "excludeInternal", so the API site and report publish every export tagged @internal. Extend the bundled configuration with "extends": ["@maverickcer/internal-package-contract/config/typedoc"].',
    ])
  })

  it("fails a modifierTags list that leaves out @internal, since TypeDoc then cannot leave those exports out", () => {
    write(
      "typedoc.json",
      JSON.stringify({
        extends: ["@maverickcer/internal-package-contract/config/typedoc"],
        modifierTags: ["@alpha", "@beta"],
      }),
    )
    expect(run().problems).toEqual([
      'typedoc.json: its "modifierTags" list replaces TypeDoc\'s own and leaves out @internal, so TypeDoc never reads the tag and "excludeInternal" leaves no export out. Add "@internal" to the list.',
    ])
  })

  it("fails a package.json script that passes --excludeInternal false, naming the script", () => {
    write("typedoc.json", BUNDLED)
    write(
      "package.json",
      JSON.stringify({
        name: "p",
        version: "0.1.0",
        scripts: {
          "docs:api": "typedoc --excludeInternal false",
          "docs:api:report": "typedoc --options typedoc.json --excludeInternal=false",
          "docs:other": "typedoc --excludeInternal",
        },
      }),
    )
    expect(run().problems).toEqual([
      'package.json: the "docs:api" script passes --excludeInternal false, so the API site or report publishes every export tagged @internal. Remove the flag to keep the bundled true.',
      'package.json: the "docs:api:report" script passes --excludeInternal false, so the API site or report publishes every export tagged @internal. Remove the flag to keep the bundled true.',
    ])
  })

  it("fails a committed API report page that carries TypeDoc's Internal flag, naming the page", () => {
    write("typedoc.json", BUNDLED)
    write(
      "docs/api-report/functions/helper.md",
      "# Function: helper()\n\n**`Internal`**\n\nA helper.\n",
    )
    write(
      "docs/api-report/functions/addOne.md",
      "# Function: addOne()\n\nAdds one. Internal use is fine.\n",
    )
    expect(run().problems).toEqual([
      `docs${path.sep}api-report${path.sep}functions${path.sep}helper.md: publishes an export tagged @internal (TypeDoc's **\`Internal\`** flag), which a build with stripInternal leaves out of the types. Run the report again with the bundled "excludeInternal" and commit it.`,
    ])
  })

  it("reads comments and trailing commas, as TypeDoc does", () => {
    write(
      "typedoc.jsonc",
      '{\n  // the site\n  "extends": ["@maverickcer/internal-package-contract/config/typedoc"],\n}\n',
    )
    expect(run()).toEqual({
      ok: true,
      state: "current",
      file: "typedoc.jsonc",
      files: ["typedoc.jsonc"],
    })
  })

  it("passes a plugin list of its own that keeps every bundled plugin, however they are written", () => {
    write(
      "typedoc.json",
      JSON.stringify({
        extends: ["@maverickcer/internal-package-contract/config/typedoc"],
        plugin: [
          `${A11Y}.mjs`,
          LAND,
          "./node_modules/@maverickcer/internal-package-contract/config/typedoc-legal-notice.mjs",
          "./scripts/mine.mjs",
        ],
      }),
    )
    write("scripts/mine.mjs", "export function load() {}\n")
    expect(run().state).toBe("current")
  })

  it("names the bundled plugin a plugin list of its own leaves out", () => {
    write(
      "typedoc.json",
      JSON.stringify({
        extends: ["@maverickcer/internal-package-contract/config/typedoc"],
        plugin: [A11Y, LAND, "./scripts/mine.mjs"],
      }),
    )
    expect(run()).toEqual({
      ok: true,
      state: "problem",
      problems: [
        `typedoc.json: its "plugin" list replaces the bundled one and leaves out "${LEGAL}", so the API site loses the line that ends each @legalConsiderations block ("This is not legal advice. Check your obligations with a qualified adviser."). Add it to the list.`,
      ],
    })
  })

  it("follows extends through the package's own files, the last list set winning", () => {
    write(
      "config/base.json",
      JSON.stringify({
        extends: ["@maverickcer/internal-package-contract/config/typedoc"],
        plugin: [A11Y, LAND],
      }),
    )
    write("typedoc.json", JSON.stringify({ extends: ["./config/base.json"] }))
    const problems = run().problems ?? []
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(`leaves out "${LEGAL}"`)
    expect(problems[0]).toMatch(/^config[\\/]base\.json: /u)
  })

  it("names the tags a blockTags list of its own leaves out", () => {
    write(
      "typedoc.json",
      JSON.stringify({
        extends: ["@maverickcer/internal-package-contract/config/typedoc"],
        blockTags: ["@param", "@returns", "@example", "@error"],
      }),
    )
    expect(run().problems).toEqual([
      'typedoc.json: its "blockTags" list replaces the bundled one and leaves out @remarks, @defaultValue, @deprecated, @see, @throws, @typeParam, @legalConsiderations, @tradeoffs, so TypeDoc drops those blocks from the API site. Remove the list to keep the bundled one, or add them to it.',
    ])
  })

  const TSDOC_FIX =
    'TypeDoc replaces the "blockTags" list from its configuration with this file\'s tags and warns that it did, so a build that treats warnings as errors cannot pass. Delete it: the bundled "blockTags" list already holds @error, @legalConsiderations and @tradeoffs, and API Extractor reads its tags from this package\'s config/api-extractor-tsdoc.json.'

  it("fails a tsdoc.json beside the tsconfig TypeDoc reads, which overwrites the bundled tags", () => {
    write("typedoc.json", BUNDLED)
    write("tsconfig.json", "{}")
    write(
      "tsdoc.json",
      JSON.stringify({
        extends: ["typedoc/tsdoc.json"],
        tagDefinitions: [
          { tagName: "@error", syntaxKind: "block" },
          { tagName: "@legalConsiderations", syntaxKind: "block" },
        ],
      }),
    )
    expect(run().problems).toEqual([`tsdoc.json: ${TSDOC_FIX}`])
  })

  it("looks for tsdoc.json beside the tsconfig the configuration names, through extends", () => {
    write("config/base.json", JSON.stringify({ tsconfig: "../build/tsconfig.docs.json" }))
    write(
      "typedoc.json",
      JSON.stringify({
        extends: ["@maverickcer/internal-package-contract/config/typedoc", "./config/base.json"],
      }),
    )
    write("build/tsconfig.docs.json", "{}")
    write("build/tsdoc.json", "{}")
    write("tsconfig.json", "{}")
    write("tsdoc.json", "{}")
    expect(run().problems).toEqual([`build${path.sep}tsdoc.json: ${TSDOC_FIX}`])
  })

  it("names the block tags a tsdoc.json defines that the bundled list lacks, so deleting it loses none", () => {
    write("typedoc.json", BUNDLED)
    write("tsconfig.json", "{}")
    write(
      "tsdoc.json",
      JSON.stringify({
        tagDefinitions: [
          { tagName: "@tradeoffs", syntaxKind: "block" },
          { tagName: "@since", syntaxKind: "block" },
          { tagName: "@reviewedBy", syntaxKind: "block" },
          { tagName: "@internalNote", syntaxKind: "block" },
          { tagName: "@flag", syntaxKind: "modifier" },
        ],
      }),
    )
    expect(run().problems).toEqual([
      `tsdoc.json: ${TSDOC_FIX} It also defines @reviewedBy, @internalNote, which the bundled list lacks: give typedoc.json a "blockTags" list that keeps every bundled tag and adds them.`,
    ])
  })

  it("leaves a tsdoc.json alone when TypeDoc finds no tsconfig to read it beside", () => {
    write("typedoc.json", BUNDLED)
    write("tsdoc.json", "{}")
    expect(run().state).toBe("current")
  })

  it("asks a configuration that does not extend the bundled one for every plugin and the tags", () => {
    write("typedoc.json", JSON.stringify({ entryPoints: ["src/index.ts"] }))
    const problems = run().problems ?? []
    expect(problems).toHaveLength(5)
    expect(problems[0]).toContain(`does not load "${A11Y}"`)
    expect(problems[1]).toContain(`does not load "${LAND}"`)
    expect(problems[2]).toContain(`does not load "${LEGAL}"`)
    expect(problems[3]).toContain('"blockTags"')
    expect(problems[4]).toContain('does not set "excludeInternal"')
    expect(problems.join("\n")).toContain(
      '"extends": ["@maverickcer/internal-package-contract/config/typedoc"]',
    )
  })

  it("reports a file that is not JSON, an extends it cannot find and an extends loop", () => {
    write("typedoc.json", "{ nope")
    expect(run().problems).toEqual([
      "typedoc.json is not JSON, so the check cannot read its plugins and tags. Fix it and run the contract again.",
    ])
    write("typedoc.json", JSON.stringify({ extends: ["./missing.json"] }))
    expect(run().problems).toEqual([
      'typedoc.json: extends "./missing.json", which cannot be found from there. Fix the path or install the package it names.',
    ])
    write("typedoc.json", JSON.stringify({ extends: ["./typedoc.json"] }))
    expect(run().problems).toEqual([
      'typedoc.json: extends "./typedoc.json", which extends it again. Remove the loop.',
    ])
  })

  it("reports an extends that names a folder, rather than failing to read it", () => {
    mkdirSync(path.join(dir, "sub"))
    for (const spec of ["./", "./sub"]) {
      write("typedoc.json", JSON.stringify({ extends: [spec] }))
      expect(run().problems).toEqual([
        `typedoc.json: extends "${spec}", which is a folder. Name the configuration file inside it, such as "${spec.replace(/\/?$/u, "/")}typedoc.json".`,
      ])
    }
  })

  it.skipIf(process.platform === "win32")(
    "reports a configuration it may not read, rather than failing on it",
    () => {
      write("base.json", "{}")
      chmodSync(path.join(dir, "base.json"), 0o000)
      write("typedoc.json", JSON.stringify({ extends: ["./base.json"] }))
      expect(run().problems).toEqual([
        "base.json cannot be read (EACCES), so the check cannot read its plugins and tags. Make it a file you can read, then run the contract again.",
      ])
    },
  )

  it("judges every typedoc*.json on its own: a second one's plugin list replaces the base", () => {
    write(
      "typedoc.json",
      JSON.stringify({ extends: ["@maverickcer/internal-package-contract/config/typedoc"] }),
    )
    write(
      "typedoc.markdown.json",
      JSON.stringify({
        extends: ["./typedoc.json"],
        plugin: ["typedoc-plugin-markdown", A11Y, LAND],
      }),
    )
    expect(run().problems).toEqual([
      `typedoc.markdown.json: its "plugin" list replaces the bundled one and leaves out "${LEGAL}", so the API site loses the line that ends each @legalConsiderations block ("This is not legal advice. Check your obligations with a qualified adviser."). Add it to the list.`,
    ])
  })

  it("passes when each configuration keeps every plugin, and names every one it judged", () => {
    write(
      "typedoc.json",
      JSON.stringify({ extends: ["@maverickcer/internal-package-contract/config/typedoc"] }),
    )
    write(
      "typedoc.markdown.json",
      JSON.stringify({
        extends: ["./typedoc.json"],
        plugin: ["typedoc-plugin-markdown", A11Y, LAND, LEGAL],
      }),
    )
    expect(run()).toEqual({
      ok: true,
      state: "current",
      file: "typedoc.json, typedoc.markdown.json",
      files: ["typedoc.json", "typedoc.markdown.json"],
    })
  })

  it("judges a configuration under .config/ and one a script passes with --options", () => {
    write(
      ".config/typedoc.json",
      JSON.stringify({ extends: ["@maverickcer/internal-package-contract/config/typedoc"] }),
    )
    write("docs/api.json", JSON.stringify({ plugin: [A11Y] }))
    write(
      "package.json",
      JSON.stringify({
        name: "p",
        version: "0.1.0",
        scripts: { "docs:api": "typedoc --options docs/api.json" },
      }),
    )
    const problems = run().problems ?? []
    expect(problems).toHaveLength(4)
    expect(problems[0]).toMatch(
      /^docs\/api\.json: its "plugin" list replaces the bundled one and leaves out "@maverickcer\/internal-package-contract\/config\/typedoc-a11y-landmarks"/u,
    )
    expect(problems[1]).toMatch(
      /^docs\/api\.json: its "plugin" list replaces the bundled one and leaves out "@maverickcer\/internal-package-contract\/config\/typedoc-legal-notice"/u,
    )
    expect(problems[2]).toMatch(/^docs\/api\.json: no "blockTags" list names @error/u)
    expect(problems[3]).toMatch(/^docs\/api\.json: does not set "excludeInternal"/u)
  })

  it("leaves a JSON file that is not a TypeDoc configuration alone", () => {
    write(
      "typedoc.json",
      JSON.stringify({ extends: ["@maverickcer/internal-package-contract/config/typedoc"] }),
    )
    write("typedocs-notes.json", "not json")
    write("typedoc.md", "# notes")
    expect(run().state).toBe("current")
  })

  it("asks a package configured only in JavaScript or package.json to move its options into typedoc.json", () => {
    write("typedoc.config.mjs", "export default {}\n")
    expect(run().problems).toEqual([
      "typedoc.config.mjs: the check reads TypeDoc options only from typedoc.json or typedoc.jsonc, so it cannot see whether the bundled plugins and tags are kept. Move the options into typedoc.json.",
    ])
  })
})

describe("createTypedocConfigCheck (policy)", () => {
  it("runs the bundled script and asks for JSON", () => {
    const check = createTypedocConfigCheck()
    expect(check.run).toEqual([
      "node",
      expect.stringMatching(/scripts[\\/]check-typedoc-config\.mjs$/u),
    ])
    expect(check.output).toEqual({ format: "json" })
  })

  it("passes a package with no TypeDoc configuration, and one that keeps the bundled plugins and tags", async () => {
    expect(
      await createTypedocConfigCheck().policy(
        makeContext(makeJsonResult({ ok: true, state: "absent" })),
      ),
    ).toEqual({
      outcome: "pass",
      rationale:
        "TypeDocConfig: the package has no typedoc.json, so it builds no API site to check.",
    })
    expect(
      await createTypedocConfigCheck().policy(
        makeContext(
          makeJsonResult({
            ok: true,
            state: "current",
            file: "typedoc.json",
            files: ["typedoc.json"],
          }),
        ),
      ),
    ).toEqual({
      outcome: "pass",
      rationale:
        "TypeDocConfig: each configuration (typedoc.json) loads every bundled plugin, keeps the standard's block tags and leaves out exports tagged @internal.",
    })
  })

  it("fails with each problem on its own line", async () => {
    expect(
      await createTypedocConfigCheck().policy(
        makeContext(makeJsonResult({ ok: true, state: "problem", problems: ["a", "b"] })),
      ),
    ).toEqual({
      outcome: "fail",
      rationale: "TypeDocConfig: 2 problems. Fix each one in typedoc.json:\n- a\n- b",
    })
  })

  it("fails when the script does not run to completion", async () => {
    const result = await createTypedocConfigCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(result.outcome).toBe("fail")
  })
})
