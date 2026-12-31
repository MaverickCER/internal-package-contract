// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getInline(text: string): string
export function getSlugOf(name: string): string
/** One manager's install command. */
export interface InstallCommand {
  readonly id: string
  readonly label: string
  readonly command: string
}
/** The same install in each package manager, or `undefined` when the line is not a plain registry install. */
export function installCommands(command: string): InstallCommand[] | undefined
/** The package fields the structured data reads. */
export interface SiteManifest {
  name: string
  version: string
  license?: string
  types?: string
  typings?: string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}
/** The page's schema.org `SoftwareSourceCode` description as one JSON-LD string. */
export function getSoftwareSourceCode(site: Record<string, unknown>, pkg: SiteManifest): string
/** An export or property whose doc comment records legal considerations or trade-offs. */
export interface LegalEntry {
  readonly name: string
  readonly specifier: string
  readonly legalConsiderations?: string
  readonly tradeoffs?: string
}
export function renderIndex(
  site: Record<string, unknown>,
  pkg: { name: string; version: string; license?: string },
  legal?: readonly LegalEntry[],
): string
export function renderBrief(
  site: Record<string, unknown>,
  pkg: { name: string; version: string; license?: string },
): string
