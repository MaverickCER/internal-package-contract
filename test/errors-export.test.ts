// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The error catalog is a public entry point, `@maverickcer/internal-package-contract/errors`, so a package that
// handles an error IPC raised can match its code and read the fix. Through the package name: it resolves to the
// catalog, carries its types, and is the very object the catalog module exports.
import { createRequire } from "node:module"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { IPC_ERRORS } from "@maverickcer/internal-package-contract/errors"
import * as catalog from "../scripts/errors/catalog.mjs"

const REQUIRE = createRequire(import.meta.url)

describe("@maverickcer/internal-package-contract/errors", () => {
  it("resolves to the catalog module and hands out the same object", () => {
    expect(REQUIRE.resolve("@maverickcer/internal-package-contract/errors")).toBe(
      path.resolve(import.meta.dirname, "..", "scripts", "errors", "catalog.mjs"),
    )
    expect(IPC_ERRORS).toBe(catalog.IPC_ERRORS)
    expect(IPC_ERRORS.namespace).toBe("INTERNAL_PACKAGE_CONTRACT")
  })

  it("is a published export with its types, and the files list ships both", () => {
    const manifest = REQUIRE("../package.json") as {
      exports: Record<string, unknown>
      files: string[]
    }
    expect(manifest.exports["./errors"]).toEqual({
      types: "./scripts/errors/catalog.d.mts",
      default: "./scripts/errors/catalog.mjs",
    })
    expect(manifest.files).toContain("scripts")
  })
})
