// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export type OwnSite = { owner: string; repo: string; pages: string[] }
export type OwnTarget = { kind: "blob" | "tree" | "raw" | "pages"; path: string; fragment: string }
export type OwnLinkResult = {
  url: string
  state: "OK" | "BROKEN"
  status: number
  local: true
  reason?: string
}
export function getGithubRepository(
  repository: unknown,
): { owner: string; repo: string } | undefined
export function ownSite(manifest: Record<string, unknown>): OwnSite | undefined
export function ownTarget(href: string, own: OwnSite): OwnTarget | undefined
export function ownTargetProblem(
  target: OwnTarget,
  tree: { root: string; tracked: ReadonlySet<string> },
): string | undefined
export function getIsOwnUrl(href: string, own: OwnSite): boolean
export function getIsAnsweredByTree(href: string, tree: { root: string; own: OwnSite }): boolean
export function getTrackedFiles(root: string): Set<string> | undefined
export function ownLinkResults(
  hrefs: readonly string[],
  tree: { root: string; tracked: ReadonlySet<string>; own: OwnSite },
): OwnLinkResult[]
