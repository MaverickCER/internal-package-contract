// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Runs publint for the `Packaging` check (see checks/packaging.ts) on the tarball `npm pack` makes, not on
// the working tree. The tarball is what a consumer installs, so publint reads the file list and the manifest
// npm would publish.
//
// Why `npm pack --ignore-scripts` here and not publint's own `--pack auto`: publint's packing runs the
// package's `prepare` lifecycle, often a build that first deletes `dist/`, while every other check that reads
// `dist/` is running. `scripts/run-attw.mjs` packs the same way for the same reason.
//
// It also fails a tarball that holds a private note, TODO.md or BACKLOG.md at any depth (scripts/pack/
// private-notes.mjs), and says so on stderr before publint runs, so both problems show in one run. Otherwise
// publint's exit code is passed through. The policy reads the output.

import { sync as spawnSync } from "cross-spawn"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { getPrivateNotesIn, getPrivateNotesProblem } from "./pack/private-notes.mjs"
import { readTarball } from "./packed-consumer/plan.mjs"

// Put every node_modules/.bin between this script and the filesystem root on PATH, so `publint` resolves
// whether this package is installed normally or symlinked.
for (let dir = import.meta.dirname; ;) {
  const bin = path.join(dir, "node_modules", ".bin")
  if (existsSync(bin)) process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`
  const parent = path.dirname(dir)
  if (parent === dir) break
  dir = parent
}

const PACK_DIR = mkdtempSync(path.join(tmpdir(), "ipc-publint-pack-"))

try {
  const pack = spawnSync(
    "npm",
    ["pack", "--pack-destination", PACK_DIR, "--loglevel=silent", "--ignore-scripts"],
    { encoding: "utf8" },
  )
  if (pack.error) throw pack.error
  const filename = pack.stdout.trim().split(/\r?\n/).at(-1) ?? ""
  if (pack.status !== 0 || filename === "") {
    throw new Error(
      `npm pack failed (exit ${String(pack.status)}). Run \`npm pack --ignore-scripts\` in the package folder and fix what it prints.\n${pack.stderr || pack.stdout}`,
    )
  }

  const tarball = path.join(PACK_DIR, filename)
  const notes = getPrivateNotesIn(readTarball(readFileSync(tarball)).map((entry) => entry.name))
  if (notes.length > 0) process.stderr.write(`${getPrivateNotesProblem(notes)}\n`)

  const result = spawnSync("publint", ["run", tarball, "--pack", "false"], {
    stdio: "inherit",
  })
  if (result.error) throw result.error
  const publintStatus = typeof result.status === "number" ? result.status : 1
  process.exitCode = notes.length > 0 ? 1 : publintStatus
} finally {
  rmSync(PACK_DIR, { recursive: true, force: true })
}
