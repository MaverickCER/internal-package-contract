// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { spawnSync } from "node:child_process"
import path from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")

// The upgrade command, the changesets and the release notes send consumers to MIGRATING.md, and MIGRATING.md sends them
// to SECURITY.md for the overrides recipe they copy, so both have to be in the tarball they install, where they can
// read them from node_modules. npm adds neither by default.
describe("the published tarball", () => {
  it("holds MIGRATING.md and SECURITY.md next to README.md", { timeout: 180_000 }, () => {
    const pack = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: ROOT,
      encoding: "utf8",
      shell: process.platform === "win32",
    })
    expect(pack.status, pack.stderr).toBe(0)
    const [report] = JSON.parse(pack.stdout) as [{ files: { path: string }[] }]
    const files = report.files.map((file) => file.path)
    expect(files).toContain("README.md")
    expect(files).toContain("MIGRATING.md")
    expect(files).toContain("SECURITY.md")
  })
})
