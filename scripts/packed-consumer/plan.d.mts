// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function readTarball(gzipped: Buffer): { name: string; content: Buffer }[]
export function getTarballFiles(gzipped: Buffer): string[]
export function getTargetFiles(target: unknown): string[]
export function getEntryPoints(manifest: {
  name: string
  exports?: unknown
  main?: string
}): { specifier: string; require: boolean; json: boolean }[]
export function getPromisedFiles(manifest: {
  exports?: unknown
  main?: string
  bin?: string | Record<string, string>
}): string[]
export function getMissingFromTarball(
  promised: readonly string[],
  packed: readonly string[],
): string[]
export function getMissingPackage(output: string): string | undefined
export function classifyFailure(
  output: string,
  manifest: {
    peerDependencies?: Record<string, string>
    peerDependenciesMeta?: Record<string, unknown>
  },
): { kind: "peer"; peer: string } | { kind: "broken"; reason: string }
