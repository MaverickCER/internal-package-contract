// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const DEFAULT_TIMEOUT_MS: number
export const DEFAULT_MAX_RETRIES: number
export const DEFAULT_MAX_WAIT_MS: number
export const DEFAULT_BACKOFF_MS: number
export const HOST_LIMITS: Readonly<Record<string, Readonly<HostLimit>>>
export interface HostLimit {
  maxConcurrent: number
  minIntervalMs: number
}
export interface GuardOptions {
  limits?: Record<string, HostLimit>
  timeoutMs?: number
  maxRetries?: number
  maxWaitMs?: number
  backoffMs?: number
  sleep?: (ms: number) => Promise<void>
  getNow?: () => number
}
export class NetworkGuardError extends Error {
  code: "timeout" | "rate-limited"
  constructor(message: string, code: "timeout" | "rate-limited")
}
export function getRateLimitWaitMs(
  response: unknown,
  now: number,
  attempt: number,
  backoffMs: number,
): number | undefined
export interface Guard {
  peakConcurrency(host: string): number
  request<T>(host: string, run: (signal: AbortSignal) => Promise<T>): Promise<T>
}
export function createGuard(options?: GuardOptions): Guard
export function getGuardedFetch(
  guard: Guard,
  url: string,
  init?: RequestInit,
  fetchImpl?: typeof fetch,
): Promise<{ status: number; ok: boolean; headers: Headers; text: string }>
export function runCommand(
  command: string,
  args: string[],
  options?: { signal?: AbortSignal; cwd?: string; http?: boolean },
): Promise<{
  status: number | null
  exitCode: number | null
  headers: Record<string, string>
  stdout: string
  stderr: string
  error?: Error
}>
export function getUtcDay(now: number): string
export interface DayCache {
  lookup(identity: string): { value: unknown } | undefined
  store(identity: string, value: unknown): void
  through<T>(
    identity: string,
    run: () => Promise<T>,
    accept: (value: T) => boolean,
  ): Promise<{ value: T; cached: boolean }>
}
export function createDayCache(options: {
  cwd: string
  env: Record<string, string | undefined>
  getNow?: () => number
  sleep?: (ms: number) => Promise<void>
  lockWaitMs?: number
}): DayCache
export function getNetworkContext(
  options: { env: Record<string, string | undefined>; cwd?: string } & GuardOptions,
): { guard: Guard; cache: DayCache }
