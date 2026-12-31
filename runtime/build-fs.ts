// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The filesystem a package's `./build` entry is handed by its caller.
 *
 * `./build` is a library surface, so it never imports `node:fs` itself (the `no-node-fs` rule enforces that).
 * Every public options object carries a required `fs` of this type. The CLI builds one over `node:fs/promises`;
 * a test hands in the same adapter or an in-memory fake. Real filesystem work still happens; the capability is
 * handed in rather than acquired.
 *
 * The signatures mirror `node:fs/promises`, so a thin adapter is a drop-in value. The entry and stat types are
 * structural ({@link BuildDirent}, {@link BuildStats}) rather than Node's own, so the boundary does not leak
 * Node's types. Only the operations the build code calls are declared.
 *
 * This file is the canonical source; a package carries a managed copy (`src/_ipc/build-fs.ts`, see `sync`).
 *
 * @remarks
 * Every method acts with the privileges of whatever adapter the caller passes, so the adapter decides which
 * paths the build can read or write. `stat` and `realpath` follow symlinks; `readdir` lists a link as the
 * entry it is. A rejected promise carries the adapter's own error (for the Node adapter, an `ENOENT` or
 * `EACCES` error). Text is always UTF-8.
 *
 * @example
 * ```ts
 * import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises"
 * import type { BuildFileSystem } from "./_ipc/build-fs.js"
 *
 * const fs: BuildFileSystem = {
 *   readFile,
 *   writeFile,
 *   mkdir: async (dir, options) => void (await mkdir(dir, options)),
 *   readdir,
 *   stat,
 *   realpath,
 * }
 * console.log(typeof (await fs.realpath("."))) // "string"
 * ```
 *
 * @see {@link BuildDirent}
 * @see {@link BuildStats}
 */
export interface BuildFileSystem {
  /** Read a UTF-8 text file. Rejects if the path doesn't exist or isn't readable. */
  readonly readFile: (path: string, encoding: "utf8") => Promise<string>
  /** Write a UTF-8 text file, creating or truncating it. The parent directory must already exist. */
  readonly writeFile: (path: string, data: string, encoding: "utf8") => Promise<void>
  /** Create a directory and every missing parent. A no-op if it already exists. */
  readonly mkdir: (path: string, options: { readonly recursive: true }) => Promise<void>
  /** List a directory's entries with their file-type info. */
  readonly readdir: (
    path: string,
    options: { readonly withFileTypes: true },
  ) => Promise<readonly BuildDirent[]>
  /** Stat a path (following symlinks). Rejects if the path doesn't exist. */
  readonly stat: (path: string) => Promise<BuildStats>
  /** Resolve a path to its canonical, symlink-free absolute form. */
  readonly realpath: (path: string) => Promise<string>
}

/**
 * One directory entry from {@link BuildFileSystem.readdir}: the subset of Node's `Dirent` the build code
 * reads.
 *
 * @remarks
 * A Node `Dirent` satisfies this type as it is. An entry that is a symlink reports `false` from both
 * methods in Node's adapter, so a caller that wants to follow links calls `stat` on the path.
 *
 * @example
 * ```ts
 * import type { BuildDirent } from "./_ipc/build-fs.js"
 *
 * const entry: BuildDirent = { name: "src", isDirectory: () => true, isFile: () => false }
 * console.log(`${entry.name} ${String(entry.isDirectory())}`) // "src true"
 * ```
 *
 * @see {@link BuildFileSystem}
 */
export interface BuildDirent {
  readonly name: string
  /** Same contract as Node's `Dirent.isDirectory()`. */
  readonly isDirectory: () => boolean
  /** Same contract as Node's `Dirent.isFile()`. */
  readonly isFile: () => boolean
}

/**
 * A path's stat info from {@link BuildFileSystem.stat}: the subset of Node's `Stats` the build code reads.
 *
 * @remarks
 * A Node `Stats` satisfies this type as it is. `stat` follows symlinks, so `isFile()` describes the link's
 * target.
 *
 * @example
 * ```ts
 * import type { BuildStats } from "./_ipc/build-fs.js"
 *
 * const stats: BuildStats = { isFile: () => true, size: 2048 }
 * console.log(stats.isFile() && stats.size <= 1_000_000) // true
 * ```
 *
 * @see {@link BuildFileSystem}
 */
export interface BuildStats {
  /** Same contract as Node's `Stats.isFile()`. */
  readonly isFile: () => boolean
  /** Size in bytes: read by the package-schema resolver to enforce a size ceiling. */
  readonly size: number
}
