// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/** The checks that judge the repository, not one package; a workspace run executes each once, at the root. */
export const REPOSITORY_CHECKS: readonly string[]
export interface Workspace {
  readonly name: string
  readonly dir: string
  readonly path: string
  readonly dependencies: readonly string[]
}
export interface WorkspaceDeclaration {
  readonly manager: "npm" | "pnpm"
  readonly patterns: readonly string[]
}
export function readDeclaration(root: string): WorkspaceDeclaration | undefined
export function expandPatterns(root: string, patterns: readonly string[]): string[]
export function discoverWorkspaces(root: string): Workspace[]
export function getIsWorkspaceRoot(root: string): boolean
export function findWorkspace(workspaces: readonly Workspace[], query: string): Workspace
export function getAffectedWorkspaces(
  files: readonly string[],
  workspaces: readonly Workspace[],
): { packages: Workspace[]; outside: string[] }
