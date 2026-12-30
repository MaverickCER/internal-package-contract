// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getDevDependencyRef(packageJson: string): string | undefined
export function getWorkflowPins(text: string): { line: number; ref: string; comment: string }[]
export function checkPins(input: {
  packageJson: string
  lockfile: string | undefined
  workflows: readonly { file: string; text: string }[]
}): { applies: boolean; problems: string[] }
export function getIsRegistryDependency(packageJson: string): boolean
