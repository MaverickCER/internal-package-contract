import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { SUPPORTED } from "../scripts/init/package-manager.mjs"
import { getManifestAdditions, planExisting, planNew, renderPlan } from "../scripts/init/plan.mjs"

// What `init` says it will write, in full, for a package that has nothing, one that has everything and the cases in
// between. A change to the template or its tables shows here as the lines a user would read.
const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..")
let cwd = ""
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-plan-exact-"))
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))
const put = (file: string, text = ""): void => {
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
  writeFileSync(path.join(cwd, file), text)
}
type Input = Parameters<typeof planExisting>[0]
const plan = (over: Partial<Omit<Input, "flags">> = {}, flags: Partial<Input["flags"]> = {}) =>
  planExisting({
    cwd,
    packageRoot: PACKAGE_ROOT,
    manifest: {},
    alreadyAdopted: false,
    pin: "github:o/ipc#v1",
    manager: "npm",
    ...over,
    flags: { docs: false, strict: false, github: false, ...flags },
  })
const MARKER = "<!-- ipc:begin entry-points -->"

describe("getManifestAdditions", () => {
  const TEMPLATE = {
    scripts: { build: "npm run a", test: "vitest", contract: "x" },
    devDependencies: {
      "@maverickcer/internal-package-contract": "1",
      "internal-package-contract": "1",
      "npm run kept": "npm run kept",
      typescript: "7",
    },
  }

  it("adds each field's entries the manifest lacks, and never this package itself", () => {
    expect(getManifestAdditions({}, TEMPLATE, "npm")).toEqual({
      scripts: { build: "npm run a", test: "vitest", contract: "x" },
      devDependencies: { "npm run kept": "npm run kept", typescript: "7" },
      overrides: {},
    })
    expect(
      getManifestAdditions(
        { scripts: { test: "mine" }, devDependencies: { typescript: "5" } },
        { ...TEMPLATE, overrides: { a: "1" } },
        "npm",
      ),
    ).toEqual({
      scripts: { build: "npm run a", contract: "x" },
      devDependencies: { "npm run kept": "npm run kept" },
      overrides: { a: "1" },
    })
  })

  it("writes the scripts, and only them, for the package manager in use", () => {
    // `init` supports npm alone today, so the test adds a second manager to the table.
    Object.assign(SUPPORTED, { pnpm: { run: "pnpm run" } })
    expect(getManifestAdditions({}, TEMPLATE, "pnpm")).toEqual({
      scripts: { build: "pnpm run a", test: "vitest", contract: "x" },
      devDependencies: { "npm run kept": "npm run kept", typescript: "7" },
      overrides: {},
    })
  })
})

describe("the plan for an existing package", () => {
  it("lists everything for a package that has nothing", () => {
    expect(renderPlan(plan())).toMatchInlineSnapshot(`
      "[init] would write 52 file(s):
        + .gitignore
        + .gitattributes
        + .editorconfig
        + .gitmessage
        + .github/workflows/contract.yml
        + .github/workflows/release.yml (written once the lockfile pins a commit)
        + .github/workflows/scorecard.yml
        + .github/workflows/dependency-advisories.yml
        + .github/workflows/sync-internal-package-contract.yml (written once the lockfile pins a commit)
        + .github/dependabot.yml
        + CODEOWNERS
        + SECURITY.md
        + CONTRIBUTING.md
        + benchmarks/README.md
        + benchmarks/WRITING-BENCHMARKS.md
        + benchmarks/READING-BENCHMARKS.md
        + .nvmrc
        + .repo-contract/exceptions/environment.json
        + .github/workflows/env-rotation.yml
        + .changeset/config.json
        + CODE_OF_CONDUCT.md
        + SUPPORT.md
        + RELEASING.md
        + docs/surface.json
        + AGENTS.md
        + .github/ISSUE_TEMPLATE/bug_report.yml
        + .github/ISSUE_TEMPLATE/config.yml
        + .github/ISSUE_TEMPLATE/feature_request.yml
        + .github/pull_request_template.md
        + .markdownlint-cli2.jsonc
        + .npmrc
        + .prettierignore
        + ADOPTION.md
        + CITATION.cff
        + CODE_REVIEW.md
        + LICENSE
        + README.md
        + VERSIONING.md
        + ci/env.schema.ts
        + eslint.config.js
        + knip.json
        + prettier.config.mjs
        + scripts/emit-dts-shims.mjs
        + stryker.config.mjs
        + tsconfig.build.json
        + tsconfig.json
        + tsup.config.ts
        + typedoc.json
        + typedoc.markdown.json
        + vitest.config.ts
        + .repo-contract/adoption.json (adoption mode)
        + package-lock.json (written by install)
      [init] would change 9 setting(s):
        ~ package.json devDependencies: @maverickcer/internal-package-contract = github:o/ipc#v1
        ~ package.json scripts: contract = "internal-package-contract"
        ~ package.json repository: added from the owner and name
        ~ package.json scripts: adds clean, build, dev, typecheck, test, test:coverage, lint, format, format:check, docs:api, docs:api:report, docs:env, version, release, benchmark, benchmark:check, verify, prepublishOnly
        ~ package.json devDependencies: adds @changesets/cli, @types/node, @vitest/coverage-v8, eslint, eslint-config-prettier, prettier, tsup, typedoc, typedoc-plugin-markdown, typescript, typescript-eslint, vitest
        ~ package.json internal-package-contract.copies: lists the shared documents and files the package carries
        ~ git core.hooksPath: node_modules/@maverickcer/internal-package-contract/hooks
        ~ git commit.template: .gitmessage
        ~ adoption mode: on for ninety days, nothing promoted
      "
    `)
  })

  it("lists almost nothing for a package that has it all", () => {
    for (const { path: file } of plan().files) put(file, file.endsWith(".json") ? "{}" : MARKER)
    const { files, settings } = plan({
      alreadyAdopted: true,
      manifest: {
        scripts: { contract: "internal-package-contract" },
        repository: "o/a",
      },
    })
    expect(files).toEqual([
      { path: "package-lock.json", action: "modify", note: "written by install" },
    ])
    expect(settings.map(({ target }) => target)).toMatchInlineSnapshot(`
      [
        "package.json scripts",
        "package.json devDependencies",
        "package.json internal-package-contract.copies",
        "git core.hooksPath",
        "git commit.template",
      ]
    `)
  })

  it("adds the API map to an AGENTS.md without one, and replaces the shared documents when asked", () => {
    for (const { path: file } of plan().files) put(file, file.endsWith(".json") ? "{}" : "mine")
    expect(renderPlan(plan({ alreadyAdopted: true }, { docs: true }))).toMatchInlineSnapshot(`
      "[init] would write 7 file(s):
        ! CODE_OF_CONDUCT.md (--docs)
        ! SUPPORT.md (--docs)
        ! RELEASING.md (--docs)
        ! benchmarks/WRITING-BENCHMARKS.md (--docs)
        ! benchmarks/READING-BENCHMARKS.md (--docs)
        ~ AGENTS.md (adds the generated API map)
        ~ package-lock.json (written by install)
      [init] would change 7 setting(s):
        ~ package.json scripts: contract = "internal-package-contract"
        ~ package.json repository: added from the owner and name
        ~ package.json scripts: adds clean, build, dev, typecheck, test, test:coverage, lint, format, format:check, docs:api, docs:api:report, docs:env, version, release, benchmark, benchmark:check, verify, prepublishOnly
        ~ package.json devDependencies: adds @changesets/cli, @types/node, @vitest/coverage-v8, eslint, eslint-config-prettier, prettier, tsup, typedoc, typedoc-plugin-markdown, typescript, typescript-eslint, vitest
        ~ package.json internal-package-contract.copies: lists the shared documents and files the package carries
        ~ git core.hooksPath: node_modules/@maverickcer/internal-package-contract/hooks
        ~ git commit.template: .gitmessage
      "
    `)
  })

  it("starts adoption mode only for a package that is neither adopted nor strict", () => {
    const getAdoption = (alreadyAdopted: boolean, strict: boolean) => {
      const { files, settings } = plan({ alreadyAdopted }, { strict })
      return [
        ...files.filter((file) => file.note === "adoption mode"),
        ...settings.filter((setting) => setting.target === "adoption mode"),
      ]
    }
    const started = [
      { path: ".repo-contract/adoption.json", action: "create", note: "adoption mode" },
      { target: "adoption mode", change: "on for ninety days, nothing promoted" },
    ]
    expect(getAdoption(false, false)).toEqual(started)
    expect(getAdoption(true, false)).toEqual([])
    expect(getAdoption(false, true)).toEqual([])
    expect(getAdoption(true, true)).toEqual([])
    put(".repo-contract/adoption.json")
    expect(getAdoption(false, false)).toEqual(started.slice(1))
  })

  it("names only the scripts a manifest lacks, and the ruleset only when asked", () => {
    const template = plan().settings.find(({ target }) => target === "package.json scripts")
    expect(template).toEqual({
      target: "package.json scripts",
      change: 'contract = "internal-package-contract"',
    })
    const { settings } = plan(
      { alreadyAdopted: true, manifest: { scripts: { contract: "mine" } } },
      { github: true },
    )
    expect(
      settings.filter(
        ({ change }) => /\bcontract\b(?! =)/u.test(change) && change.startsWith("adds"),
      ),
    ).toEqual([])
    expect(settings.at(-1)).toEqual({
      target: "GitHub branch protection",
      change: "a ruleset on the default branch, through the gh CLI",
    })
  })
})

describe("the plan for a new package", () => {
  const input = { packageRoot: PACKAGE_ROOT, name: "@o/new", manager: "npm" }

  it("lists the whole template and each setting", () => {
    expect(renderPlan(planNew({ ...input, github: false, spec: undefined })))
      .toMatchInlineSnapshot(`
      "[init] would write 61 file(s):
        + .changeset/README.md
        + .changeset/config.json
        + .github/ISSUE_TEMPLATE/bug_report.yml
        + .github/ISSUE_TEMPLATE/config.yml
        + .github/ISSUE_TEMPLATE/feature_request.yml
        + .github/pull_request_template.md
        + .github/workflows/dependency-advisories.yml
        + .github/workflows/env-rotation.yml
        + .github/workflows/scorecard.yml
        + .github/workflows/sync-internal-package-contract.yml
        + .markdownlint-cli2.jsonc
        + .npmrc
        + .prettierignore
        + ADOPTION.md
        + AGENTS.md
        + CITATION.cff
        + CODEOWNERS
        + CODE_OF_CONDUCT.md
        + CODE_REVIEW.md
        + LICENSE
        + README.md
        + RELEASING.md
        + SUPPORT.md
        + VERSIONING.md
        + benchmarks/benchmark.config.json
        + benchmarks/budgets.mjs
        + benchmarks/suite.mjs
        + ci/env.schema.ts
        + docs/api-report/README.md
        + docs/surface.json
        + eslint.config.js
        + knip.json
        + package.json
        + prettier.config.mjs
        + scripts/emit-dts-shims.mjs
        + scripts/smoke-floor.mjs
        + src/index.ts
        + stryker.config.mjs
        + test/docs-pack-links.test.ts
        + test/index.test.ts
        + tsconfig.build.json
        + tsconfig.json
        + tsup.config.ts
        + typedoc.json
        + typedoc.markdown.json
        + vitest.config.ts
        + .gitignore
        + .gitattributes
        + .editorconfig
        + .gitmessage
        + .github/workflows/contract.yml
        + .github/workflows/release.yml (written after install, once the lockfile pins a commit)
        + .github/dependabot.yml
        + SECURITY.md
        + CONTRIBUTING.md
        + benchmarks/README.md
        + benchmarks/WRITING-BENCHMARKS.md
        + benchmarks/READING-BENCHMARKS.md
        + .nvmrc
        + .repo-contract/exceptions/environment.json
        + package-lock.json (written by install)
      [init] would change 4 setting(s):
        ~ git: starts a repository when the folder has none
        ~ package.json: name = @o/new, scripts for npm
        ~ git core.hooksPath: node_modules/@maverickcer/internal-package-contract/hooks
        ~ git commit.template: .gitmessage
      "
    `)
  })

  it("names an explicit version, and the ruleset when asked", () => {
    expect(planNew({ ...input, github: true, spec: "1.2.3" }).settings).toEqual([
      { target: "git", change: "starts a repository when the folder has none" },
      { target: "package.json", change: "name = @o/new, scripts for npm" },
      {
        target: "package.json devDependencies",
        change: "@maverickcer/internal-package-contract = 1.2.3",
      },
      {
        target: "git core.hooksPath",
        change: "node_modules/@maverickcer/internal-package-contract/hooks",
      },
      { target: "git commit.template", change: ".gitmessage" },
      {
        target: "GitHub branch protection",
        change: "a ruleset on the default branch, through the gh CLI",
      },
    ])
  })
})

describe("renderPlan", () => {
  it("marks each action and shows a note only when there is one", () => {
    expect(
      renderPlan({
        files: [
          { path: "a", action: "create" },
          { path: "b", action: "replace", note: "why" },
          { path: "c", action: "modify" },
        ],
        settings: [{ target: "t", change: "c" }],
      }),
    ).toBe(
      "[init] would write 3 file(s):\n  + a\n  ! b (why)\n  ~ c\n[init] would change 1 setting(s):\n  ~ t: c\n",
    )
  })
})
