// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const SARIF_VERSION: "2.1.0"
export const SARIF_SCHEMA: string
export interface Place {
  uri: string
  line: number
  column?: number
}
export function getLocationsIn(text: string): Place[]
/** A SARIF 2.1.0 location: one file and line a failing check's rationale names. */
export interface SarifLocation {
  physicalLocation: {
    artifactLocation: { uri: string; uriBaseId: "%SRCROOT%" }
    region: { startLine: number; startColumn?: number }
  }
}
/** A SARIF 2.1.0 result: one failing check, or up to 100 of the places it names when it names more. */
export interface SarifResult {
  ruleId: string
  ruleIndex: number
  level: "error"
  message: { text: string }
  locations?: SarifLocation[]
  properties: { class: string; advisory: boolean }
}
/** A SARIF 2.1.0 log with the one run IPC writes: one rule per failing check, and a result for each 100 places it names (one when it names fewer). */
export interface SarifLog {
  $schema: string
  version: typeof SARIF_VERSION
  runs: [
    {
      tool: {
        driver: {
          name: string
          version: string
          informationUri: string
          rules: { id: string; name: string; shortDescription: { text: string } }[]
        }
      }
      invocations: { executionSuccessful: boolean; endTimeUtc: string }[]
      results: SarifResult[]
    },
  ]
}
export function renderSarif(
  report: {
    checks: readonly { id: string; class: string; rationale: string }[]
    advisory?: readonly string[]
    passed: boolean
    generatedAt: string
  },
  options: { toolVersion: string },
): SarifLog
