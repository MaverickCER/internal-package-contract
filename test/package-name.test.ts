import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import {
  COMMAND,
  CONFIG_KEY,
  LEGACY_PACKAGE_NAME,
  PACKAGE_NAME,
  lockEntry,
  getStandardDependency,
} from "../scripts/package-name.mjs"
import {
  renameLegacyPackage,
  renameManifest,
  renameReferences,
} from "../scripts/upgrade/rename.mjs"
import { getEmptyHooksPath } from "./support.js"

const ROOT = path.join(import.meta.dirname, "..")
const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  name: string
  bin: Record<string, string>
}

describe("the names this package goes by", () => {
  it("is published under the scope, and keeps the unscoped command and settings key", () => {
    expect(MANIFEST.name).toBe(PACKAGE_NAME)
    expect(PACKAGE_NAME).toBe("@maverickcer/internal-package-contract")
    expect(Object.keys(MANIFEST.bin)).toEqual([COMMAND])
    expect(COMMAND).toBe("internal-package-contract")
    expect(CONFIG_KEY).toBe("internal-package-contract")
  })

  it("names this package in every changeset by its package.json name, which changesets matches", () => {
    const folder = path.join(ROOT, ".changeset")
    const wrong = readdirSync(folder)
      .filter((file) => file.endsWith(".md") && file !== "README.md")
      .flatMap((file) => {
        const front =
          /^---\n([\s\S]*?)\n---/u.exec(readFileSync(path.join(folder, file), "utf8"))?.[1] ?? ""
        return front
          .split("\n")
          .map((line) => /^"([^"]+)":/u.exec(line)?.[1])
          .filter((name) => name !== undefined && name !== MANIFEST.name)
          .map((name) => `${file}: ${String(name)}`)
      })
    expect(wrong).toEqual([])
  })

  it("tells a person to start with the scoped name, never with a bare npx the registry would answer", () => {
    // Outside an installed package, `npx internal-package-contract` asks the npm registry for the unscoped name,
    // which this package does not own. `init` is the command run before the package is installed, and `--yes` or
    // `--package` reach the registry without asking; inside a package, the bare command resolves to the local bin.
    const registryReach =
      /\b(?:npx|npm exec)\s+(?:(?:-y|--yes)\s+)?internal-package-contract\s+init\b|\bnpx\s+(?:-y|--yes)\s+internal-package-contract\b|(?:-p|--package)[ =]internal-package-contract\b/u
    const listed = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    expect(listed.status).toBe(0)
    const shipped = listed.stdout
      .split("\0")
      .filter((file) => /\.(?:[cm]?[jt]s|md|json|ya?ml)$/u.test(file))
      .filter(
        (file) =>
          !file.startsWith("test/") && file !== "CHANGELOG.md" && file !== "package-lock.json",
      )
    const found = shipped.flatMap((file) =>
      readFileSync(path.join(ROOT, file), "utf8")
        .split("\n")
        .flatMap((line, index) =>
          registryReach.test(line) ? [`${file}:${String(index + 1)}`] : [],
        ),
    )
    expect(found).toEqual([])
  })

  it("scaffolds a package with the dependency under the scoped name", () => {
    const template = JSON.parse(
      readFileSync(path.join(ROOT, "template", "package", "package.json"), "utf8"),
    ) as { devDependencies: Record<string, string> }
    expect(template.devDependencies[PACKAGE_NAME]).toBe("^{{ipcVersion}}")
    expect(template.devDependencies[LEGACY_PACKAGE_NAME]).toBeUndefined()
  })

  it("finds the dependency under the scoped name first, then the old one", () => {
    expect(getStandardDependency({ devDependencies: { [PACKAGE_NAME]: "^0.22.0" } })).toEqual({
      name: PACKAGE_NAME,
      spec: "^0.22.0",
      legacy: false,
    })
    expect(
      getStandardDependency({ dependencies: { [LEGACY_PACKAGE_NAME]: "github:o/r#v0.21.0" } }),
    ).toEqual({ name: LEGACY_PACKAGE_NAME, spec: "github:o/r#v0.21.0", legacy: true })
    expect(
      getStandardDependency({
        devDependencies: { [LEGACY_PACKAGE_NAME]: "old", [PACKAGE_NAME]: "new" },
      })?.spec,
    ).toBe("new")
    expect(getStandardDependency({ devDependencies: { other: "1" } })).toBeUndefined()
    expect(getStandardDependency(undefined)).toBeUndefined()
  })

  it("reads the lockfile entry under either name", () => {
    const entry = { resolved: "https://registry.npmjs.org/x.tgz", version: "0.22.0" }
    expect(lockEntry({ packages: { [`node_modules/${PACKAGE_NAME}`]: entry } })).toEqual(entry)
    expect(lockEntry({ packages: { [`node_modules/${LEGACY_PACKAGE_NAME}`]: entry } })).toEqual(
      entry,
    )
    expect(lockEntry({ packages: {} })).toBeUndefined()
    expect(lockEntry({})).toBeUndefined()
    expect(lockEntry(undefined)).toBeUndefined()
  })
})

describe("renaming a package off the old name", () => {
  const manifestText = `{
  "name": "x",
  "scripts": {
    "contract": "internal-package-contract",
    "benchmark": "node node_modules/internal-package-contract/scripts/benchmark/run-suite.mjs b.mjs"
  },
  "prettier": "internal-package-contract/prettier",
  "devDependencies": {
    "a": "1",
    "internal-package-contract": "github:MaverickCER/internal-package-contract#v0.21.0"
  },
  "internal-package-contract": {
    "checks": ["AgentSkill"]
  }
}
`

  it("renames the dependency and the paths, in place, and leaves the settings key and the command alone", () => {
    const renamed = renameManifest(manifestText)
    expect(renamed).toBe(`{
  "name": "x",
  "scripts": {
    "contract": "internal-package-contract",
    "benchmark": "node node_modules/@maverickcer/internal-package-contract/scripts/benchmark/run-suite.mjs b.mjs"
  },
  "prettier": "@maverickcer/internal-package-contract/prettier",
  "devDependencies": {
    "a": "1",
    "@maverickcer/internal-package-contract": "github:MaverickCER/internal-package-contract#v0.21.0"
  },
  "internal-package-contract": {
    "checks": ["AgentSkill"]
  }
}
`)
    const parsed = JSON.parse(renamed) as Record<string, unknown>
    expect(parsed[CONFIG_KEY]).toEqual({ checks: ["AgentSkill"] })
  })

  it("renames import specifiers and leaves workflow paths, strings and the settings key alone", () => {
    const text = [
      'import config from "internal-package-contract/eslint"',
      "const all = await import('internal-package-contract')",
      "const typedoc = require(`internal-package-contract/config/typedoc`)",
      'export * from "internal-package-contract"',
      '{ "extends": "internal-package-contract/tsconfig" }',
      'const key = "internal-package-contract"',
      "uses: MaverickCER/internal-package-contract/.github/workflows/contract.yml@abc # v0.21.0",
      "run: node node_modules/internal-package-contract/scripts/audit-pins.mjs",
      "npx internal-package-contract sync",
      '      - dependency-name: "internal-package-contract"',
      "      dependency-name: internal-package-contract # moved by pin sync",
      "      dependency-name: internal-package-contract-fork",
    ].join("\n")
    expect(renameReferences(text).split("\n")).toEqual([
      'import config from "@maverickcer/internal-package-contract/eslint"',
      "const all = await import('@maverickcer/internal-package-contract')",
      "const typedoc = require(`@maverickcer/internal-package-contract/config/typedoc`)",
      'export * from "@maverickcer/internal-package-contract"',
      '{ "extends": "@maverickcer/internal-package-contract/tsconfig" }',
      'const key = "internal-package-contract"',
      "uses: MaverickCER/internal-package-contract/.github/workflows/contract.yml@abc # v0.21.0",
      "run: node node_modules/@maverickcer/internal-package-contract/scripts/audit-pins.mjs",
      "npx internal-package-contract sync",
      '      - dependency-name: "@maverickcer/internal-package-contract"',
      '      dependency-name: "@maverickcer/internal-package-contract" # moved by pin sync',
      "      dependency-name: internal-package-contract-fork",
    ])
  })

  it("leaves a quoted path into the repository's .github/ alone: it names a file, not an import", () => {
    const text = [
      'const workflow = "internal-package-contract/.github/workflows/contract.yml"',
      "See `internal-package-contract/.github/workflows/release.yml` for the release job.",
      "path: 'internal-package-contract/.github/dependabot.yml'",
      'import "internal-package-contract/.config/x"',
    ].join("\n")
    expect(renameReferences(text).split("\n")).toEqual([
      'const workflow = "internal-package-contract/.github/workflows/contract.yml"',
      "See `internal-package-contract/.github/workflows/release.yml` for the release job.",
      "path: 'internal-package-contract/.github/dependabot.yml'",
      'import "@maverickcer/internal-package-contract/.config/x"',
    ])
  })

  it("changes nothing a second time", () => {
    const once = renameManifest(manifestText)
    expect(renameManifest(once)).toBe(once)
    const code = 'import x from "internal-package-contract/logs"'
    expect(renameReferences(renameReferences(code))).toBe(renameReferences(code))
  })

  describe("in a git checkout", () => {
    let dir = ""
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true })
    })

    it("rewrites the tracked files, and skips the lockfile, the changelog and untracked files", () => {
      dir = mkdtempSync(path.join(tmpdir(), "ipc-rename-"))
      const put = (file: string, text: string): void => {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
        writeFileSync(path.join(dir, file), text)
      }
      const lock = `{ "packages": { "node_modules/internal-package-contract": { "version": "0.21.0" } } }\n`
      const changelog = 'Import "internal-package-contract/eslint".\n'
      put("package.json", manifestText)
      put("package-lock.json", lock)
      put("CHANGELOG.md", changelog)
      put("eslint.config.js", 'export { default } from "internal-package-contract/eslint"\n')
      put("notes.txt", 'see "internal-package-contract/eslint"\n')
      const getGit = (...args: string[]): void => {
        expect(spawnSync("git", args, { cwd: dir }).status).toBe(0)
      }
      getGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
      getGit("add", "-A")
      put("untracked.js", 'import "internal-package-contract/logs"\n')

      const result = renameLegacyPackage(dir)

      expect(result).toEqual({ changed: ["eslint.config.js", "package.json"] })
      expect(readFileSync(path.join(dir, "eslint.config.js"), "utf8")).toBe(
        'export { default } from "@maverickcer/internal-package-contract/eslint"\n',
      )
      expect(readFileSync(path.join(dir, "package-lock.json"), "utf8")).toBe(lock)
      expect(readFileSync(path.join(dir, "CHANGELOG.md"), "utf8")).toBe(changelog)
      expect(readFileSync(path.join(dir, "notes.txt"), "utf8")).toBe(
        'see "internal-package-contract/eslint"\n',
      )
      expect(readFileSync(path.join(dir, "untracked.js"), "utf8")).toBe(
        'import "internal-package-contract/logs"\n',
      )
      expect(
        (
          JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as Record<
            string,
            unknown
          >
        )[CONFIG_KEY],
      ).toEqual({ checks: ["AgentSkill"] })
    })

    it("leaves alone what is installed, what is gone from the folder and what names nothing old", () => {
      dir = mkdtempSync(path.join(tmpdir(), "ipc-rename-"))
      const put = (file: string, text: string): void => {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
        writeFileSync(path.join(dir, file), text)
      }
      const getGit = (...args: string[]): void => {
        expect(spawnSync("git", args, { cwd: dir }).status).toBe(0)
      }
      const old = 'import "internal-package-contract/logs"\n'
      // A version beside the old name is a dependency entry in the root package.json only.
      const settings = '{ "internal-package-contract": "0.21.0" }\n'
      put("app/node_modules/dep/index.js", old)
      put("gone.js", old)
      put("same.js", "export {}\n")
      put("settings.json", settings)
      put("used.js", old)
      getGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
      getGit("add", "-A", "-f")
      rmSync(path.join(dir, "gone.js"))

      expect(renameLegacyPackage(dir)).toEqual({ changed: ["used.js"] })
      expect(readFileSync(path.join(dir, "app/node_modules/dep/index.js"), "utf8")).toBe(old)
      expect(existsSync(path.join(dir, "gone.js"))).toBe(false)
      expect(readFileSync(path.join(dir, "settings.json"), "utf8")).toBe(settings)
    })

    it("says what to do when git cannot list the files", () => {
      dir = mkdtempSync(path.join(tmpdir(), "ipc-rename-"))
      const result = renameLegacyPackage(dir)
      expect(result).toEqual({
        error:
          "git could not list the files here, so the references to the old name cannot be found. Run `git status` in this folder, fix what it reports, then run upgrade again.",
      })
    })
  })
})
