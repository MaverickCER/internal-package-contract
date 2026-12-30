// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function ownImports(
  text: string,
  name: string,
): { specifier: string; form: "import" | "require" }[]
export function getDocCommentLines(text: string): Set<number>
export function getFenceBlocks(
  text: string,
): { open: number; before: boolean; lines: Set<number> }[]
export function getFencedLines(text: string): Set<number>
export function matchExport(
  exports: unknown,
  subpath: string,
): { key: string; target: unknown } | undefined
export function importProblem(input: {
  readonly name: string
  readonly exports: unknown
  readonly file: string
  readonly line: number
  readonly specifier: string
  readonly form: "import" | "require"
}): string | undefined
export function readMode(file: string): "doc-comments" | "all" | "fences" | undefined
export function getDocumentedImportProblems(input: {
  readonly manifest: {
    readonly name?: unknown
    readonly private?: unknown
    readonly exports?: unknown
  }
  readonly files: readonly { readonly file: string; readonly text: string }[]
}):
  | { state: "exempt"; reason: string }
  | { state: "checked"; files: number; imports: number; problems: string[] }
