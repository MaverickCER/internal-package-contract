// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function planAddCheck(input: { name: string; packageJson: string | undefined }): {
  problems: string[]
  text?: string
  already?: boolean
}
