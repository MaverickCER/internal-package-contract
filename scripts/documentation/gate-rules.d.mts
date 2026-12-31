// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const OPTIONS_TYPE_NAME: RegExp
export function getSeesRelativePath(text: string): boolean
export function seeProblems(item: Record<string, unknown>): string[]
export function getExampleProblems(item: Record<string, unknown>): string[]
export function splitSignature(signature: string): {
  parameters: Map<string, string>
  returns: string
}
export function getOptionsTypes(items: Record<string, unknown>[]): Set<string>
export function getInterfaceMemberProblems(
  item: Record<string, unknown>,
  options: boolean,
): string[]
export function getUnresolvedSiteLinks(
  root: string,
  links: string[],
  where: { siteUrl: string; built: string },
): string[]
export function getSiteOf(
  root: string,
  pkg: unknown,
): { siteUrl: string; resources: string[] } | undefined
