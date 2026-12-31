// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { spawnSync } from "node:child_process"

export interface Expectation {
  readonly test: string
  readonly expectation: string
}
export type BehaviorScan =
  | { readonly state: "no-base"; readonly base: string }
  | {
      readonly state: "compared"
      readonly files: number
      readonly lost: readonly (Expectation & { readonly file: string })[]
      readonly statements: readonly string[]
    }
export function listExpectations(file: string, text: string): Expectation[]
export function getLostExpectations(before: Expectation[], after: Expectation[]): Expectation[]
export function getStatements(text: string): string[]
export function scanBehavior(
  cwd: string,
  baseBranch: string,
  spawn?: typeof spawnSync,
): BehaviorScan
