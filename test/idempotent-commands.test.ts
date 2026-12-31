// Each command that writes into a consumer leaves the same bytes when run again: the second run of `sync --apply`,
// `sync --apply --update`, `sync --add <copy>` or the workflow re-pin changes no file, adds none and removes none.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { run as sync } from "../scripts/managed-files/sync.mjs"
import { getRepinWorkflows } from "../scripts/repin-workflows.mjs"

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..")
const SHA = "0123456789abcdef0123456789abcdef01234567"
const QUIET = { writeOut: () => {}, writeError: () => {} }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-idempotent-"))
  writeFileSync(path.join(dir, "package.json"), "{}\n")
  writeFileSync(
    path.join(dir, "package-lock.json"),
    JSON.stringify({
      packages: {
        "node_modules/internal-package-contract": {
          resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
        },
      },
    }),
  )
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Every file under the consumer, with its bytes and modification time, so a rewrite of equal bytes shows too. */
function getSnapshot(): Record<string, { text: string; mtimeMs: number }> {
  const files: Record<string, { text: string; mtimeMs: number }> = {}
  const walk = (folder: string): void => {
    for (const entry of readdirSync(path.join(dir, folder), { withFileTypes: true })) {
      const rel = path.join(folder, entry.name)
      if (entry.isDirectory()) walk(rel)
      else
        files[rel] = {
          text: readFileSync(path.join(dir, rel), "utf8"),
          mtimeMs: statSync(path.join(dir, rel)).mtimeMs,
        }
    }
  }
  walk("")
  return files
}

it.each([
  ["sync --apply", ["--apply"]],
  ["sync --apply --update", ["--apply", "--update"]],
  ["sync --add ci-jobs-test", ["--add", "ci-jobs-test"]],
])("%s run twice changes nothing the second time", (_name, argv) => {
  expect(sync({ argv, cwd: dir, packageRoot: PACKAGE_ROOT, io: QUIET })).toBe(0)
  const first = getSnapshot()
  expect(Object.keys(first).length).toBeGreaterThan(2)
  expect(sync({ argv, cwd: dir, packageRoot: PACKAGE_ROOT, io: QUIET })).toBe(0)
  expect(getSnapshot()).toEqual(first)
})

it("the workflow re-pin run twice changes nothing the second time", () => {
  expect(sync({ argv: ["--apply"], cwd: dir, packageRoot: PACKAGE_ROOT, io: QUIET })).toBe(0)
  const next = "fedcba9876543210fedcba9876543210fedcba98"
  expect(
    getRepinWorkflows(dir, "internal-package-contract", next, "v9.9.9").length,
  ).toBeGreaterThan(0)
  const first = getSnapshot()
  expect(getRepinWorkflows(dir, "internal-package-contract", next, "v9.9.9")).toEqual([])
  expect(getSnapshot()).toEqual(first)
})
