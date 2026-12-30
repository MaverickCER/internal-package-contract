// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The one place a real, absolute path becomes the path a generated artifact publishes.
 *
 * Absolute paths originate once, at discovery, and are right for every internal read. In a committed JSON or
 * Markdown file they are a bug: `/home/someone/dev/app/src/user.ts` is machine-specific, makes two machines'
 * regeneration differ for no reason, and leaks a local layout into a reviewed document. Models therefore store
 * the root-relative path, produced here as the last step before they are returned. Anything that later needs a
 * real path re-derives it with {@link resolveAbsolutePath}.
 *
 * This file is the canonical source; a package carries a managed copy (`src/_ipc/display-path.ts`, see `sync`).
 * It uses only `node:path`.
 */
import path from "node:path"

/**
 * Renders `filePath` relative to `root`, POSIX-separated whatever the platform.
 *
 * Two deliberate non-conversions:
 *
 * - An already-relative `filePath` is returned as given (POSIX-normalized). That makes the function
 *   idempotent, which matters because a model's `file` is relativized once and then passed through render
 *   helpers that call this again. Resolving a relative path against `process.cwd()` first, which is what
 *   `path.relative` does on its own, silently gives a wrong answer whenever the working directory is not `root`.
 * - An absolute path that would need to climb outside `root` is returned unchanged, never rewritten into a
 *   `../` escape. A file discovered in another package legitimately lives outside `root`, and its absolute path
 *   is the only unambiguous thing to say about it.
 *
 * @remarks
 * The result uses `/` on every platform, so a file written on Windows and one written on macOS agree. The
 * function does not touch the file system and does not resolve symlinks. A path inside `root` whose first
 * segment merely starts with two dots (`..cache/x.ts`) is inside `root` and is relativized.
 * @param root - The directory paths are published relative to.
 * @param filePath - An absolute path, or one already relative to `root`.
 * @returns The path to publish.
 * @example
 * ```ts
 * import { formatDisplayPath } from "./_ipc/display-path.js"
 *
 * console.log(formatDisplayPath("/repo", "/repo/src/user.ts")) // "src/user.ts"
 * console.log(formatDisplayPath("/repo", "src/user.ts")) // "src/user.ts"
 * console.log(formatDisplayPath("/repo", "/elsewhere/user.ts")) // "/elsewhere/user.ts"
 * ```
 * @see {@link resolveAbsolutePath}
 */
export function formatDisplayPath(root: string, filePath: string): string {
  if (!path.isAbsolute(filePath)) return filePath.split(path.sep).join("/")
  const relative = path.relative(root, filePath)
  // Outside `root` means a `..` segment, not a name that merely starts with two dots (`..cache/x.ts` is inside).
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    return filePath
  return relative.split(path.sep).join("/")
}

/**
 * The inverse of {@link formatDisplayPath}: turns a published `file` back into a real, absolute path for filesystem
 * or import work. `path.resolve` rather than `path.join`, because `formatDisplayPath` leaves an out-of-root absolute
 * path unchanged and `resolve` returns such a path untouched, where `join` would produce `root + absolute`.
 *
 * @remarks
 * A relative `root` is resolved against `process.cwd()`. The result is normalized, so a `..` segment in
 * `filePath` is collapsed and can lead outside `root`. A caller that reads or writes the result treats
 * `filePath` as untrusted input and checks the result against `root` first. The function does not touch the
 * file system.
 * @param root - The directory paths are published relative to.
 * @param filePath - A published path.
 * @returns The absolute path.
 * @example
 * ```ts
 * import path from "node:path"
 * import { resolveAbsolutePath, formatDisplayPath } from "./_ipc/display-path.js"
 *
 * const root = path.resolve("repo")
 * const file = resolveAbsolutePath(root, "src/user.ts")
 * console.log(file === path.join(root, "src", "user.ts")) // true
 * console.log(formatDisplayPath(root, file)) // "src/user.ts"
 * ```
 * @see {@link formatDisplayPath}
 */
export function resolveAbsolutePath(root: string, filePath: string): string {
  return path.resolve(root, filePath)
}
