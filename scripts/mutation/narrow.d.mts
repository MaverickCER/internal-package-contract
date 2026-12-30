// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function narrowMutation(scope: { scope: string; mutate?: readonly string[] } | undefined): {
  skip: boolean
  args: string[]
  key: string
}
