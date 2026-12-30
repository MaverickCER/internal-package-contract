// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const SKIPPED_TEMPLATE: RegExp
export interface PlannedFile {
  path: string
  action: "create" | "replace" | "modify"
  note?: string
}
export interface PlannedSetting {
  target: string
  change: string
}
export interface Plan {
  files: PlannedFile[]
  settings: PlannedSetting[]
}
export function getManifestAdditions(
  manifest: Record<string, unknown>,
  template: Record<string, unknown>,
  manager: string,
): {
  scripts: Record<string, string>
  devDependencies: Record<string, string>
  overrides: Record<string, string>
}
export function planExisting(input: {
  cwd: string
  packageRoot: string
  manifest: Record<string, unknown>
  alreadyAdopted: boolean
  pin: string
  manager: string
  flags: { docs: boolean; strict: boolean; github: boolean }
}): Plan
export function planNew(input: {
  packageRoot: string
  name: string
  manager: string
  github: boolean
  spec: string | undefined
}): Plan
export function renderPlan(plan: Plan): string
export const ADOPT_LINK: string
export function getNextSteps(manager: string): string
