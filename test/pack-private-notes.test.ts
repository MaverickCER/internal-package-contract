// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  PRIVATE_NOTES,
  getPrivateNotesIn,
  getPrivateNotesProblem,
} from "../scripts/pack/private-notes.mjs"

const RUNNER = path.resolve(import.meta.dirname, "..", "scripts", "run-publint.mjs")

describe("getPrivateNotesIn", () => {
  it("names TODO.md and BACKLOG.md at any depth, in any case", () => {
    expect(PRIVATE_NOTES).toEqual(["TODO.md", "BACKLOG.md"])
    expect(
      getPrivateNotesIn([
        "package.json",
        "TODO.md",
        "docs/BACKLOG.md",
        "a/b/todo.md",
        "README.md",
        "TODO.md.bak",
        "NOT-TODO.md",
        "docs/todo-list.md",
      ]),
    ).toEqual(["TODO.md", "docs/BACKLOG.md", "a/b/todo.md"])
  })

  it("says which files, and how to keep them out", () => {
    expect(getPrivateNotesProblem(["docs/BACKLOG.md", "TODO.md"])).toBe(
      'Packaging: the tarball would publish private notes: TODO.md, docs/BACKLOG.md. List only what ships in package.json "files", or add them to .npmignore, then run the contract again.',
    )
  })
})

describe("the Packaging runner and private notes", () => {
  let dir: string | undefined
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })
  const getPkg = (files: Record<string, string>) => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-private-notes-"))
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "notes-demo",
        version: "1.0.0",
        type: "module",
        main: "index.js",
        license: "MIT",
      }),
    )
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      writeFileSync(path.join(dir, file), text)
    }
    return spawnSync(process.execPath, [RUNNER], { cwd: dir, encoding: "utf8" })
  }

  it("fails a package whose tarball holds TODO.md or BACKLOG.md, naming each", () => {
    const result = getPkg({
      "index.js": "export {}\n",
      "TODO.md": "x\n",
      "notes/BACKLOG.md": "y\n",
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      "Packaging: the tarball would publish private notes: TODO.md, notes/BACKLOG.md.",
    )
  }, 180_000)

  it("does not report notes that .npmignore keeps out", () => {
    const result = getPkg({
      "index.js": "export {}\n",
      "TODO.md": "x\n",
      ".npmignore": "TODO.md\n",
    })
    expect(result.stderr).not.toContain("private notes")
  }, 180_000)
})
