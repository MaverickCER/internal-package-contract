// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getHooksPathFor(input: {
  installed: boolean
  packageHooks: string
  prefix?: string
}): string
export function run(input: {
  inRepo: boolean
  installed: boolean
  packageHooks: string
  prefix?: string
  git: (args: string[]) => number
  write: (text: string) => void
}): number
