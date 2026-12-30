// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// No file this package ships holds a macOS home path. A package that installs it greps its own staged tree for one
// before a release, and the managed copies sync writes (src/_ipc/*) are files it cannot edit, so an example path in
// a doc comment here would fail every consumer's check.
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
// A macOS home path: `/Users/`, a name, then a slash, as a real machine path has. The bare token alone, as in this
// comment or a quoted needle, is not one. The release-turn grep of a staged tree uses the same pattern.
const HOME = /\/Users\/[^/"'\s]+\//u

/** @returns every file under one entry of package.json "files", relative with `/`. */
function getFilesUnder(entry: string): string[] {
  const full = path.join(ROOT, entry)
  if (!statSync(full, { throwIfNoEntry: false })?.isDirectory()) {
    return statSync(full, { throwIfNoEntry: false })?.isFile() === true ? [entry] : []
  }
  return readdirSync(full, { recursive: true, withFileTypes: true })
    .filter((dirent) => dirent.isFile())
    .map((dirent) =>
      path.relative(ROOT, path.join(dirent.parentPath, dirent.name)).split(path.sep).join("/"),
    )
    .filter((file) => !file.split("/").includes("node_modules"))
}

describe("the shipped files", () => {
  it("hold no macOS home path, so a consumer's grep of its staged tree finds none in the managed copies", () => {
    const { files } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      files: string[]
    }
    const shipped = files.flatMap((entry) => getFilesUnder(entry.replace(/\/+$/u, "")))
    expect(shipped.length).toBeGreaterThan(100)
    const hits = shipped.flatMap((file) =>
      readFileSync(path.join(ROOT, file), "utf8")
        .split("\n")
        .flatMap((line, index) => (HOME.test(line) ? [`${file}:${String(index + 1)}`] : [])),
    )
    expect(hits).toEqual([])
  })

  it("matches a real home path and not the bare token", () => {
    expect(HOME.test("see /Users/someone/dev/app/src/user.ts")).toBe(true)
    expect(HOME.test("/Users/x/y")).toBe(true)
    expect(HOME.test('const needle = "/Users/"')).toBe(false)
    expect(HOME.test("`/Users/`, a name, then a slash")).toBe(false)
    expect(HOME.test("see /home/someone/dev/app/src/user.ts")).toBe(false)
  })
})
