// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const COPIES: readonly {
  name: string
  from: string
  to: string
  kind?: "copy" | "doc" | "file"
  requires?: readonly string[]
}[]
export function wrapWithRequired(
  name: string,
  copies?: readonly { name: string; requires?: readonly string[] }[],
): string[]
export function copyHeader(from: string): string
export function getEnrolledCopies(cwd: string): string[]
export const MANAGED: readonly { from: string; to: string; kind: "workflow" | "json" }[]
export function getMeaning(
  kind: "workflow" | "json" | "copy" | "doc" | "file",
  text: string,
): string
export function getDocHeader(from: string): string
export function getDocVars(cwd: string): {
  name: string
  repo: string
  owner: string
  ownerLower: string
}
export function pinOf(text: string): { ipcRef: string; ipcSha: string } | undefined
export function renderManaged(
  templateText: string,
  pins: { ipcRef: string; ipcSha: string },
): string
export interface ManagedState {
  to: string
  state: "current" | "missing" | "drifted"
  wanted: string
  have: string | undefined
}
export function inspectManaged(input: {
  cwd: string
  packageRoot: string
  pins: { ipcRef: string; ipcSha: string }
}): ManagedState[]
