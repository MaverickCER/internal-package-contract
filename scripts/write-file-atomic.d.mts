// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function renameIntoPlace(from: string, to: string): void
export function writeFileAtomic(
  file: string,
  data: string | Uint8Array,
  options?: { mode?: number },
): void
export function writeFileAtomicAsync(
  file: string,
  data: string | Uint8Array,
  options?: { mode?: number },
): Promise<void>
