// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// scripts/network-guard.mjs for its own tests, with a bound on every call that could wait for ever. A broken limiter,
// a request with no time limit or a process whose end nobody hears leaves a promise pending. The test would then wait
// out its whole time limit, once for each such fault, and a mutation run tries many of them. Here the call fails with
// what it was. No call in those tests takes two seconds, so 30 leaves a loaded machine its room.
import * as real from "../../scripts/network-guard.mjs"

const LIMIT_MS = 30_000

/** @returns what `call` settles with, or a rejection that names it once the limit has passed. */
export async function getSettled<T>(what: string, call: Promise<T>, limitMs = LIMIT_MS) {
  let timer: NodeJS.Timeout | undefined
  const stuck = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what} did not settle in ${String(limitMs)} ms`)),
      limitMs,
    )
  })
  try {
    return await Promise.race([call, stuck])
  } finally {
    clearTimeout(timer)
  }
}

type Guard = ReturnType<typeof real.createGuard>
type Cache = ReturnType<typeof real.createDayCache>

const getBoundedGuard = (guard: Guard): Guard => ({
  ...guard,
  request: (host, run) => getSettled(`a request to ${host}`, guard.request(host, run)),
})

const getBoundedCache = (cache: Cache): Cache => ({
  ...cache,
  through: (identity, run, accept) =>
    getSettled(`the cached call "${identity}"`, cache.through(identity, run, accept)),
})

export const createGuard: typeof real.createGuard = (options) =>
  getBoundedGuard(real.createGuard(options))

export const createDayCache: typeof real.createDayCache = (options) =>
  getBoundedCache(real.createDayCache(options))

export const runCommand: typeof real.runCommand = (command, args, options) =>
  getSettled(`the command ${command}`, real.runCommand(command, args, options))

export const getNetworkContext: typeof real.getNetworkContext = (options) => {
  const { guard, cache } = real.getNetworkContext(options)
  return { guard: getBoundedGuard(guard), cache: getBoundedCache(cache) }
}
