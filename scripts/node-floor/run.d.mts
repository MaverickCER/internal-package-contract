// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const SMOKE_SCRIPT: string
export const NODE_FLOOR_KEYS: string[]
export interface SkippedExport {
  export: string
  reason: string
}
export function getNodeFloorOptions(
  block: unknown,
  exportsMap: Record<string, unknown>,
): { consumerDependencies: string[]; skipExports: SkippedExport[] }
export function listExportEntries(manifest: Record<string, unknown>): Record<string, unknown>
export function getNotLoadedReason(subpath: string, target: unknown): string | undefined
export function listLoadKinds(subpath: string, target: unknown): ("import" | "require")[]
export function getExportsModule(input: {
  name: string
  entries: Record<string, unknown>
  skipped: SkippedExport[]
}): string
export function getLockedVersion(lock: unknown, name: string): string | undefined
export function listParentModules(folder: string): string[]
export function run(options: {
  argv: string[]
  cwd: string
  io: { writeOut: (text: string) => void; writeError: (text: string) => void }
  hooks?: { npm?: string; tmpdir?: string }
}): number
