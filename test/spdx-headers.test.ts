// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/**
 * REUSE 3.3 asks every file to name its license and holder. A source file carries both as comments at
 * the top, after a shebang if it has one. Files that cannot carry a comment (JSON, CSS, shell hooks,
 * the secretlint ignore list) are covered by `REUSE.toml`.
 *
 * "Shipped" means the source files reached from the `files` entries of `package.json`. The `template`
 * entry is scaffold text copied into consumer packages; those copies take their owner's header, so it is
 * not read here.
 */
const ROOT = path.resolve(import.meta.dirname, "..")
const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  license: string
  files: string[]
}
const SOURCE = /\.(?:mjs|cjs|js|mts|cts|ts)$/u

function getSourcesUnder(entry: string): string[] {
  const full = path.join(ROOT, entry)
  if (statSync(full).isFile()) return SOURCE.test(entry) ? [entry] : []
  return readdirSync(full, { withFileTypes: true }).flatMap((child) => {
    const relative = path.posix.join(entry, child.name)
    return child.isDirectory()
      ? getSourcesUnder(relative)
      : SOURCE.test(child.name)
        ? [relative]
        : []
  })
}

/** The two header lines of a source file, after a shebang line if there is one. */
function getHeaderOf(text: string): string[] {
  const lines = text.split("\n")
  return lines.slice(lines[0]?.startsWith("#!") ? 1 : 0).slice(0, 2)
}

// A `!` entry excludes what npm would otherwise pack (TODO.md, BACKLOG.md); it is a pattern, not a path to read.
const SHIPPED = MANIFEST.files
  .filter((entry) => entry !== "template" && !entry.startsWith("!"))
  .flatMap(getSourcesUnder)

describe("SPDX headers on shipped source files", () => {
  it("reads the shipped files from package.json", () => {
    expect(SHIPPED.length).toBeGreaterThan(300)
    expect(SHIPPED).toContain("bin/contract.mjs")
    expect(SHIPPED).toContain("ci/env.schema.ts")
    expect(SHIPPED).toContain("contract.ts")
  })

  it("starts every file with the SPDX-License-Identifier of the package license", () => {
    const wrong = SHIPPED.filter(
      (file) =>
        getHeaderOf(readFileSync(path.join(ROOT, file), "utf8"))[0] !==
        `// SPDX-License-Identifier: ${MANIFEST.license}`,
    )
    expect(
      wrong,
      `Add "// SPDX-License-Identifier: ${MANIFEST.license}" as the first line (after a shebang) of each file.`,
    ).toEqual([])
  })

  it("names the holder on the line after it", () => {
    const wrong = SHIPPED.filter(
      (file) =>
        !/^\/\/ SPDX-FileCopyrightText: \d{4} \S.*$/u.test(
          getHeaderOf(readFileSync(path.join(ROOT, file), "utf8"))[1] ?? "",
        ),
    )
    expect(
      wrong,
      'Add "// SPDX-FileCopyrightText: <year> <holder>" under the license line of each file.',
    ).toEqual([])
  })

  it("keeps the shebang of an executable first, so it still runs", () => {
    const text = readFileSync(path.join(ROOT, "bin/contract.mjs"), "utf8")
    expect(text.startsWith("#!/usr/bin/env node\n// SPDX-License-Identifier: ")).toBe(true)
  })

  it("lists the same license in REUSE.toml for the files that cannot carry a comment", () => {
    const reuse = readFileSync(path.join(ROOT, "REUSE.toml"), "utf8")
    expect(reuse).toContain("version = 1")
    expect(reuse).toContain(`SPDX-License-Identifier = "${MANIFEST.license}"`)
    expect(reuse).toContain('"config/**.json"')
    expect(reuse).toContain('"hooks/pre-commit"')
  })

  it("reads a header after a shebang and rejects a missing one", () => {
    expect(getHeaderOf("#!/usr/bin/env node\n// a\n// b\ncode")).toEqual(["// a", "// b"])
    expect(getHeaderOf("// a\n// b\ncode")).toEqual(["// a", "// b"])
    expect(getHeaderOf("export {}\n")[0]).not.toBe(
      `// SPDX-License-Identifier: ${MANIFEST.license}`,
    )
  })
})
