// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { IPC_ERRORS } from "./catalog.mjs"

/** The folder the pages are written to, relative to the package root. */
export declare const PAGES_DIRECTORY: string
/** One generated file: a path inside the pages folder and its text. */
export interface PlannedPage {
  readonly path: string
  readonly text: string
}
/** Text for one table cell: line breaks become a space and a pipe is escaped. */
export declare function getCellText(text: string): string
/** Lays out a table with every column padded to its widest cell, the way Prettier writes one. */
export declare function getTableLines(
  head: readonly string[],
  rows: readonly (readonly string[])[],
): string[]
/** Plans every page as data: the index and one page per code. It reads nothing and writes nothing. */
export declare function planPages(catalog?: typeof IPC_ERRORS): PlannedPage[]
/** Compares the pages in `directory` with the planned ones; empty when they match. */
export declare function getPageDrift(directory: string, planned: readonly PlannedPage[]): string[]
/** Writes the planned pages and removes the pages of codes that no longer exist. */
export declare function writePages(directory: string, planned: readonly PlannedPage[]): string[]
/** The command's body: `--check` or `--write`. Returns the process exit code. */
export declare function run(
  argv: readonly string[],
  cwd: string,
  io: { writeOut: (text: string) => void; writeError: (text: string) => void },
): number
