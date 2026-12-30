// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Reads the overrides recipe SECURITY.md gives a package that installs this one, so the offline test and the release
// test (test/release/overrides-recipe.release.ts) check the same words a reader copies.

/** What SECURITY.md's "Advisories in development tools" section says. */
export interface SecurityRecipe {
  /** The `overrides` block of its JSON fence: the scoped overrides a package copies. */
  readonly overrides: Record<string, Record<string, string>>
  /** The lines of its `sh` fence: the commands for a package whose lock predates the overrides. */
  readonly commands: readonly string[]
  /** The first-column keys of its table of this package's own overrides beyond the recipe. */
  readonly ownOverrides: readonly string[]
}

const SECTION = "\n## Advisories in development tools\n"

/**
 * @param text - SECURITY.md.
 * @returns the recipe, the commands and this package's own extra overrides.
 * @throws {Error} naming what is missing, when the section, a fence or the table cannot be found.
 */
export function getSecurityRecipe(text: string): SecurityRecipe {
  const start = text.indexOf(SECTION)
  if (start < 0) throw new Error('SECURITY.md has no "## Advisories in development tools" section')
  const end = text.indexOf("\n## ", start + SECTION.length)
  const section = text.slice(start, end < 0 ? undefined : end)
  const json = /```json\n([\s\S]*?)\n```/u.exec(section)
  if (json === null) throw new Error("the section has no ```json fence with the overrides")
  const sh = /```sh\n([\s\S]*?)\n```/u.exec(section)
  if (sh === null) throw new Error("the section has no ```sh fence with the commands")
  const parsed = JSON.parse(String(json[1])) as {
    overrides?: Record<string, Record<string, string>>
  }
  if (parsed.overrides === undefined) throw new Error('the ```json fence has no "overrides" object')
  return {
    overrides: parsed.overrides,
    commands: String(sh[1])
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#")),
    ownOverrides: [...section.matchAll(/^\| `([^`]+)` → /gmu)].map((match) => String(match[1])),
  }
}
