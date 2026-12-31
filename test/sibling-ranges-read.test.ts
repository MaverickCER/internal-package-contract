import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readManifest } from "../scripts/sibling-ranges-read.mjs"

const SCRIPT = path.resolve(import.meta.dirname, "../scripts/sibling-ranges-read.mjs")
let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-sibling-read-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("the SiblingRanges reader", () => {
  it("gives the text of package.json as it is written, or says there is none", () => {
    expect(readManifest(dir)).toEqual({ ok: true, state: "none" })
    writeFileSync(path.join(dir, "package.json"), "{ not json é")
    expect(readManifest(dir)).toEqual({ ok: true, state: "read", packageJson: "{ not json é" })
  })

  it("prints the same for the folder it runs in", () => {
    const { stdout } = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8" })
    expect(JSON.parse(stdout)).toEqual({ ok: true, state: "none" })
  })
})
