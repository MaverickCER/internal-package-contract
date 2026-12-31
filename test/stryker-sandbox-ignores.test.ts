// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { STRYKER_SANDBOX, getIsStrykerSandboxName } from "../scripts/stryker-sandbox.mjs"

const TEMPLATE = path.resolve(import.meta.dirname, "..", "template")
const read = (file: string) => readFileSync(path.join(TEMPLATE, file), "utf8")

// Stryker copies the package into `tempDirName`, `.stryker-tmp` unless a package names another, such as
// `.stryker-tmp-shard1` for a sharded run. Every tool the standard sets up has to leave each of them alone.
describe("Stryker's sandbox under any tempDirName", () => {
  it("is a root folder whose name starts .stryker-tmp, and nothing else", () => {
    for (const file of [".stryker-tmp/a.ts", ".stryker-tmp-shard1/a.ts", ".stryker-tmp2\\a.ts"])
      expect(STRYKER_SANDBOX.test(file)).toBe(true)
    for (const file of [
      "src/.stryker-tmp/a.ts",
      ".stryker-tmp",
      "stryker-tmp/a.ts",
      "a/.stryker-tmp-x/b.ts",
    ])
      expect(STRYKER_SANDBOX.test(file)).toBe(false)
    expect(getIsStrykerSandboxName(".stryker-tmp")).toBe(true)
    expect(getIsStrykerSandboxName(".stryker-tmp-shard1")).toBe(true)
    expect(getIsStrykerSandboxName("stryker-tmp")).toBe(false)
    expect(getIsStrykerSandboxName("x.stryker-tmp")).toBe(false)
  })

  it("is ignored by the scaffolded ESLint config, .gitignore and .prettierignore", () => {
    expect(read("package/eslint.config.js")).toContain('".stryker-tmp*"')
    expect(read("gitignore").split("\n")).toContain(".stryker-tmp*/")
    expect(read("package/.prettierignore").split("\n")).toContain(".stryker-tmp*")
  })
})
