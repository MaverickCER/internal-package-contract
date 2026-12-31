// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface Command {
  name: string
  group: "Start" | "Daily" | "Maintain"
  usage: string
  summary: string
  details: string
  options?: readonly (readonly [string, string])[]
}
export const COMMANDS: readonly Command[]
export function getWantsHelp(argv: readonly string[]): boolean
export function getHelpText(): string
export function getCommandHelp(name: string | undefined): string | undefined
export function getUnknownCommand(argv: readonly string[]): string | undefined
export function getNearest(word: string, names: readonly string[]): string | undefined
export function getRankedNames(word: string, names: readonly string[], count: number): string[]
