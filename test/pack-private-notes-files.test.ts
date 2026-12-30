// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The `files` lists keep private notes out of the tarball before the Packaging check has to catch them. This package's
// list ships whole folders, and the consumer template's ships every root `*.md`, so a TODO.md or BACKLOG.md placed in
// one of them would publish. Each list is copied into a scratch package, with notes planted at the root and inside
// every folder it ships, in several cases, and packed by npm itself; the tarball must hold none of them.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { getPrivateNotesIn } from "../scripts/pack/private-notes.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const NOTES = ["TODO.md", "todo.md", "Todo.md", "BACKLOG.md", "backlog.md", "Backlog.MD"]

let dir = ""
afterEach(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true })
  dir = ""
})

/** Packs a scratch package with `files`, holding a plain file and the planted notes in every folder `files` names. */
function packWithNotes(files: readonly string[]) {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-private-notes-"))
  const folders = [
    ".",
    // A folder entry: no negation, glob or extension, and not an all-caps file name such as LICENSE.
    ...files.filter(
      (entry) =>
        !entry.startsWith("!") &&
        !entry.includes("*") &&
        !entry.includes(".") &&
        entry !== entry.toUpperCase(),
    ),
  ]
  for (const folder of folders) {
    mkdirSync(path.join(dir, folder, "nested"), { recursive: true })
    writeFileSync(path.join(dir, folder, "kept.js"), "export {}\n")
    NOTES.forEach((note, index) =>
      writeFileSync(
        path.join(dir, folder, index % 2 === 0 ? note : path.join("nested", note)),
        "a note\n",
      ),
    )
  }
  writeFileSync(path.join(dir, "README.md"), "# demo\n")
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "demo-notes", version: "1.0.0", files }),
  )
  const pack = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: dir,
    encoding: "utf8",
    shell: process.platform === "win32",
  })
  expect(pack.status, pack.stderr).toBe(0)
  const [report] = JSON.parse(pack.stdout) as [{ files: { path: string }[] }]
  return { folders, paths: report.files.map((file) => file.path) }
}

const readFiles = (file: string) =>
  (JSON.parse(readFileSync(path.join(ROOT, file), "utf8")) as { files: string[] }).files

describe.each(["package.json", "template/package/package.json"])("the files list of %s", (file) => {
  it(
    "keeps every TODO.md and BACKLOG.md, in any case and at any depth, out of the tarball",
    { timeout: 180_000 },
    () => {
      const { folders, paths } = packWithNotes(readFiles(file))
      // The planting reached shipped folders: their plain files are in the tarball.
      expect(folders.length).toBeGreaterThan(1)
      expect(paths.filter((entry) => entry.endsWith("kept.js")).length).toBeGreaterThan(0)
      expect(getPrivateNotesIn(paths)).toEqual([])
    },
  )
})
