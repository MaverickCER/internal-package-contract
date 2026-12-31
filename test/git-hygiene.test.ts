import { describe, expect, it } from "vitest"
import { GIT_HYGIENE_CHECK } from "../checks/git-hygiene.js"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const CLEAN_PKG = {
  private: false,
  hasFiles: true,
  hasLicense: true,
  hasRepository: true,
  hasEnginesNode: true,
  hasType: true,
  hasPackageManager: true,
}

const CLEAN_EVIDENCE = {
  isRepo: true,
  gitignore: "node_modules\ndist\ncoverage\n.stryker-tmp\nreports\n",
  gitattributesPresent: true,
  editorconfigPresent: true,
  nvmrcPresent: true,
  tracked: ["src/index.ts"],
  conflictFiles: [],
  untrackedTargets: [],
  pkg: CLEAN_PKG,
}

describe("GIT_HYGIENE_CHECK: imports of files git does not track", () => {
  const hidden = {
    file: "scripts/run.mjs",
    specifier: "./coverage/scan.mjs",
    target: "scripts/coverage/scan.mjs",
  }
  it("blocks, naming each import and the file it resolves to, since a clean checkout will not have it", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, untrackedTargets: [hidden] })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "1 import(s) that resolve only to a file git does not track, so a clean checkout (CI, a consumer) will not have it",
    )
    expect(result.rationale).toContain(
      "scripts/run.mjs imports ./coverage/scan.mjs (scripts/coverage/scan.mjs)",
    )
  })
  it("lists every import, however many there are", async () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ ...hidden, file: `f${String(i)}.mjs` }))
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, untrackedTargets: many })),
    )
    expect(result.rationale).toContain("150 import(s)")
    const unlisted = many.filter(({ file }) => !result.rationale.includes(`${file} imports`))
    expect(
      unlisted.map(({ file }) => file),
      "each import is named",
    ).toEqual([])
    expect(result.rationale).not.toContain("…")
    expect(result.rationale).toContain(
      "f0.mjs imports ./coverage/scan.mjs (scripts/coverage/scan.mjs); f1.mjs imports",
    )
  })
})

describe("GIT_HYGIENE_CHECK", () => {
  it("fails, naming the tool, when the evidence gatherer terminated abnormally", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(makeContext(makeResult({ status: "timed_out" })))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("git-hygiene")
    expect(result.rationale).toContain("did not run to completion")
  })

  it("fails when the evidence gatherer produced no readable JSON", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Git hygiene: evidence gatherer produced no readable JSON. Run `git status` to check the repository, then run the check again.",
    })
  })

  it("fails when the parsed JSON value is null (success true)", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeResult({ output: { format: "json", success: true, value: null } })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Git hygiene: evidence gatherer produced no readable JSON. Run `git status` to check the repository, then run the check again.",
    })
  })

  it("fails when the parsed JSON value is a non-object primitive", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeResult({ output: { format: "json", success: true, value: 42 } })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Git hygiene: evidence gatherer produced no readable JSON. Run `git status` to check the repository, then run the check again.",
    })
  })

  it("fails when not a git repository", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, isRepo: false })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: "Git hygiene: not a git repository. Run `git init`.",
    })
  })

  it("passes a fully clean repo", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(makeContext(makeJsonResult(CLEAN_EVIDENCE)))
    expect(result).toEqual({
      outcome: "pass",
      rationale: "Git hygiene: repo is clean and publishable.",
    })
  })

  it("blocks on a missing .gitignore, without ALSO warning about missing essentials (there is no .gitignore content to check)", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, gitignore: undefined })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Git hygiene: blocking issue(s). Fix each one:\n- no .gitignore; run `internal-package-contract init`",
    })
  })

  it("warns (not blocks) when .gitignore is missing an essential", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, gitignore: "node_modules\n" })),
    )
    expect(result.outcome).toBe("warn")
    expect(result.rationale).toContain(".gitignore does not mention: dist, coverage")
  })

  it("blocks on a tracked file in Stryker's sandbox under the default or a custom tempDirName", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(
        makeJsonResult({
          ...CLEAN_EVIDENCE,
          tracked: [".stryker-tmp/a.ts", ".stryker-tmp-shard1/b.ts", "src/.stryker-tmp/c.ts"],
        }),
      ),
    )
    expect(result.rationale).toContain(
      "2 tracked file(s) that must not be committed: .stryker-tmp/a.ts, .stryker-tmp-shard1/b.ts",
    )
  })

  it("blocks on tracked files that must not be committed", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(
        makeJsonResult({ ...CLEAN_EVIDENCE, tracked: ["src/index.ts", "dist/index.js"] }),
      ),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "1 tracked file(s) that must not be committed: dist/index.js",
    )
  })

  it("lists 10 entries in full, with no marker", async () => {
    const badFiles = Array.from({ length: 10 }, (_, i) => `dist/${String(i)}.js`)
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, tracked: badFiles })),
    )
    expect(result.rationale).toContain(
      `10 tracked file(s) that must not be committed: ${badFiles.join(", ")}`,
    )
    expect(result.rationale).not.toContain("…")
    expect(result.rationale).not.toContain("Stryker was here")
  })

  it("lists every tracked file that must not be committed, however many there are", async () => {
    const badFiles = Array.from({ length: 150 }, (_, i) => `dist/${String(i)}.js`)
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, tracked: badFiles })),
    )
    expect(result.rationale).toContain(
      `150 tracked file(s) that must not be committed: ${badFiles.join(", ")}`,
    )
    expect(result.rationale).not.toContain("…")
  })

  it("blocks on an unresolved merge-conflict marker, joining multiple files with a comma", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, conflictFiles: ["src/a.ts", "src/b.ts"] })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("unresolved merge-conflict marker(s) in: src/a.ts, src/b.ts")
  })

  it("blocks a non-private package.json with no files array", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, pkg: { ...CLEAN_PKG, hasFiles: false } })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain('no "files" array')
  })

  it("does not require files for a private package.json", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(
        makeJsonResult({
          ...CLEAN_EVIDENCE,
          pkg: { ...CLEAN_PKG, private: true, hasFiles: false, hasRepository: false },
        }),
      ),
    )
    expect(result.outcome).toBe("pass")
  })

  it("warns, with the exact heading/footer and one bulleted line, on a single non-blocking issue", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, pkg: { ...CLEAN_PKG, hasLicense: false } })),
    )
    expect(result).toEqual({
      outcome: "warn",
      rationale: [
        "Git hygiene: no blocking issues; non-blocking suggestions. Fix them when the repository allows:",
        '- package.json has no "license"',
        "",
        "Run `internal-package-contract init` to scaffold the missing repo files.",
      ].join("\n"),
    })
  })

  it("warns on every missing non-blocking package.json / repo-file field, combined", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(
        makeJsonResult({
          ...CLEAN_EVIDENCE,
          gitattributesPresent: false,
          editorconfigPresent: false,
          nvmrcPresent: false,
          pkg: {
            ...CLEAN_PKG,
            hasLicense: false,
            hasRepository: false,
            hasEnginesNode: false,
            hasType: false,
          },
        }),
      ),
    )
    expect(result.outcome).toBe("warn")
    expect(result.rationale).toContain('no "license"')
    expect(result.rationale).toContain('no "repository"')
    expect(result.rationale).toContain('no "engines.node"')
    expect(result.rationale).toContain('no "type"')
    expect(result.rationale).toContain("no .gitattributes")
    expect(result.rationale).toContain("no .editorconfig")
    expect(result.rationale).toContain("no .nvmrc")
    expect(result.rationale).toContain("internal-package-contract init")
  })

  it("blocks with no 'Also (non-blocking)' section at all when there are zero warnings", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(makeJsonResult({ ...CLEAN_EVIDENCE, conflictFiles: ["src/index.ts"] })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Git hygiene: blocking issue(s). Fix each one:\n- unresolved merge-conflict marker(s) in: src/index.ts",
    })
  })

  it("reports non-blocking warnings alongside a blocking failure, exactly", async () => {
    const result = await GIT_HYGIENE_CHECK.policy(
      makeContext(
        makeJsonResult({
          ...CLEAN_EVIDENCE,
          isRepo: true,
          conflictFiles: ["src/index.ts"],
          pkg: { ...CLEAN_PKG, hasLicense: false },
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Git hygiene: blocking issue(s). Fix each one:",
        "- unresolved merge-conflict marker(s) in: src/index.ts",
        "",
        "Also (non-blocking):",
        '- package.json has no "license"',
      ].join("\n"),
    })
  })
})
