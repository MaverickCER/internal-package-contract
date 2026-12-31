// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const PROJECT_DOCUMENT_GLOBS: readonly string[]
export function getGlobToRegExp(glob: string): RegExp
export function getMatchesAny(file: string, globs: string[]): boolean
export function getNormalizedUrlName(name: string): string
export function getDocumentName(file: string): string
export function getDocumentUrl(site: string, file: string): string
export function getMarkdownListing(root: string): {
  files: string[]
  ignored: string[]
  fromGit: boolean
}
export function getMarkdownFiles(root: string): string[]
export function getRelativeLinks(markdown: string): string[]
export function getLinksToNonDocuments(root: string, globs: string[]): string[]
