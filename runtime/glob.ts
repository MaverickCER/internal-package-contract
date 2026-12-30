// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Converts one glob pattern to a `RegExp`. `**` means any number of path segments, including zero, so
 * `**\/node_modules/**` matches a root-level `node_modules` and `**\/x.ts` a root-level file. A plain `**` to
 * `.*` substitution gets both wrong.
 *
 * One implementation for every package: build-time discovery and ESLint options need the same matching, and
 * hand-kept copies had already diverged. This file is the canonical source; a package carries a managed copy
 * (`src/_ipc/glob.ts`, see `sync`).
 *
 * @remarks
 * `*` matches any run of characters inside one segment, `?` matches one character inside a segment, and
 * `**` crosses segments. A `**` that stands alone as a segment and is followed by `/` (`**\/x.ts`) also
 * matches zero segments. The regular-expression characters `. + ^ $ { } ( ) | [ ] \` are escaped, so
 * brackets and braces are literal, not classes or alternations. The result is anchored at both ends and has
 * no flags, so matching is case sensitive. Patterns come from config files; a pattern is turned into a
 * regular expression and never run as code.
 * @param pattern - a glob written with `/`: `*`, `?` and `**` are wildcards, every other character is literal.
 * @returns a `RegExp` that matches the whole of a `/`-separated path.
 * @example
 * ```ts
 * import { convertGlobToRegExp } from "./_ipc/glob.js"
 *
 * const modules = convertGlobToRegExp("**\/node_modules/**")
 * console.log(modules.test("node_modules/x/index.js")) // true
 * console.log(modules.test("packages/a/node_modules/x/index.js")) // true
 * console.log(convertGlobToRegExp("src/*.ts").test("src/lib/env.ts")) // false
 * ```
 * @see {@link getMatchesAllowList}
 */
export function convertGlobToRegExp(pattern: string): RegExp {
  let out = ""
  // First index the loop still has to handle: a `**` segment consumes the characters after its first
  // `*`. The loop walks a finite list of the pattern's own characters, so it cannot run unbounded.
  let resume = 0
  for (const [i, char] of pattern.split("").entries()) {
    if (i < resume) continue
    if (char === "*" && pattern[i + 1] === "*") {
      const precededBySlashOrStart = i === 0 || pattern[i - 1] === "/"
      const followedBySlash = pattern[i + 2] === "/"
      if (precededBySlashOrStart && followedBySlash) {
        out += "(?:.*/)?"
        resume = i + 3 // skip the second '*' and the following '/'
      } else {
        out += ".*"
        resume = i + 2 // skip the second '*'
      }
    } else if (char === "*") {
      out += "[^/]*"
    } else if (char === "?") {
      out += "[^/]"
    } else if (".+^${}()|[]\\".includes(char)) {
      out += `\\${char}`
    } else {
      out += char
    }
  }
  return new RegExp(`^${out}$`)
}

/**
 * Whether a lint rule's `allow` list covers a file. ESLint gives a rule the file's absolute path, while a config
 * writes its patterns relative to the working directory (`src/cli/**`). So each pattern is tested against the path
 * as given. When the file is inside `cwd`, it is also tested against the path from there, written with `/` on
 * every platform.
 * (`split`/`join`, not `replaceAll`: a package that carries this copy may compile for ES2020.)
 *
 * @remarks
 * The relative name is tried only when `filename` starts with `cwd` followed by a `/` or `\` separator, so
 * `/repo-two/a.ts` is not treated as inside `/repo`. Backslashes in the relative name become `/` before
 * matching. An empty `patterns` list matches nothing. Each pattern is compiled with {@link convertGlobToRegExp} on
 * every call; nothing is cached. The function reads no file.
 * @param patterns - the rule's `allow` globs.
 * @param filename - the file as ESLint names it (`context.filename`).
 * @param cwd - ESLint's working directory (`context.cwd`).
 * @returns true when any pattern matches either name.
 * @example
 * ```ts
 * import { getMatchesAllowList } from "./_ipc/glob.js"
 *
 * console.log(getMatchesAllowList(["src/cli/**"], "/repo/src/cli/main.ts", "/repo")) // true
 * console.log(getMatchesAllowList(["src/cli/**"], "/repo/src/lib/env.ts", "/repo")) // false
 * ```
 * @see {@link convertGlobToRegExp}
 * @see {@link createNoNodeFs} in `no-node-fs.ts`, which reads a rule's `allow` list with this function.
 */
export function getMatchesAllowList(
  patterns: readonly string[],
  filename: string,
  cwd: string,
): boolean {
  // A filesystem root (`/`, `C:\\`) already ends in its separator; anything else is followed by one.
  const base = cwd.endsWith("/") || cwd.endsWith("\\") ? cwd.slice(0, -1) : cwd
  const separator = filename.charAt(base.length)
  const names =
    filename.startsWith(base) && (separator === "/" || separator === "\\")
      ? [
          filename,
          filename
            .slice(base.length + 1)
            .split("\\")
            .join("/"),
        ]
      : [filename]
  return patterns.some((pattern) => names.some((name) => convertGlobToRegExp(pattern).test(name)))
}
