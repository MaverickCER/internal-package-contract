// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { setImmediate as tick } from "node:timers/promises"
import { describe, expect, it } from "vitest"
import {
  formatCanonical,
  listDoubleRedeemCases,
  listDoubleSpendCases,
  listIdempotencyKeyCases,
  listLimitOverrunCases,
  listRaceCases,
  listToctouCases,
} from "../security/concurrency/races.js"

/** A small async store. `atomic` decides whether a check and its write are one step. */
function makeStore(atomic: boolean) {
  const state = {
    balance: 100,
    spent: 0,
    redeemed: 0,
    used: false,
    seats: 0,
    files: new Set<string>(),
    created: 0,
    charges: 0,
  }
  const keys = new Map<string, string>()
  return {
    state,
    reset(): void {
      Object.assign(state, {
        balance: 100,
        spent: 0,
        redeemed: 0,
        used: false,
        seats: 0,
        files: new Set<string>(),
        created: 0,
        charges: 0,
      })
      keys.clear()
    },
    async spend(amount: number): Promise<void> {
      if (atomic) {
        if (state.balance >= amount) {
          state.balance -= amount
          state.spent += 1
        }
        await tick()
        return
      }
      const seen = state.balance
      await tick()
      if (seen >= amount) {
        state.balance = seen - amount
        state.spent += 1
      }
    },
    async redeem(): Promise<void> {
      if (atomic) {
        if (!state.used) {
          state.used = true
          state.redeemed += 1
        }
        await tick()
        return
      }
      const used = state.used
      await tick()
      if (!used) {
        state.used = true
        state.redeemed += 1
      }
    },
    async book(limit: number): Promise<void> {
      if (atomic) {
        if (state.seats < limit) state.seats += 1
        await tick()
        return
      }
      const seen = state.seats
      await tick()
      if (seen < limit) state.seats = seen + 1
    },
    async create(name: string): Promise<void> {
      if (atomic) {
        if (!state.files.has(name)) {
          state.files.add(name)
          state.created += 1
        }
        await tick()
        return
      }
      const exists = state.files.has(name)
      await tick()
      state.files.add(name)
      if (!exists) state.created += 1
    },
    async pay(key: string): Promise<string> {
      if (atomic) {
        const known = keys.get(key)
        if (known !== undefined) return known
        const reply = `charge-${String(state.charges + 1)}`
        keys.set(key, reply)
        state.charges += 1
        await tick()
        return reply
      }
      const known = keys.get(key)
      await tick()
      if (known !== undefined) return known
      state.charges += 1
      const reply = `charge-${String(state.charges)}`
      keys.set(key, reply)
      return reply
    },
  }
}

const run = async (cases: ReturnType<typeof listRaceCases>) => cases[0]?.run()

describe("listRaceCases presets", () => {
  it("passes every preset on an atomic store and fails each on one that checks then writes", async () => {
    for (const atomic of [true, false]) {
      const store = makeStore(atomic)
      const common = { reset: () => store.reset(), n: 6 }
      const results = [
        await run(
          listDoubleSpendCases({
            ...common,
            runAction: () => store.spend(100),
            observe: () => ({ balance: store.state.balance, spent: store.state.spent }),
          }),
        ),
        await run(
          listDoubleRedeemCases({
            ...common,
            runAction: () => store.redeem(),
            observe: () => ({ used: store.state.used, redeemed: store.state.redeemed }),
          }),
        ),
        await run(
          listLimitOverrunCases({
            ...common,
            runAction: () => store.book(2),
            observe: () => store.state.seats,
          }),
        ),
        await run(
          listToctouCases({
            ...common,
            runAction: () => store.create("a"),
            observe: () => ({ files: [...store.state.files], created: store.state.created }),
          }),
        ),
        await run(
          listIdempotencyKeyCases({
            ...common,
            runAction: () => store.pay("k1"),
            observe: () => ({ charges: store.state.charges }),
          }),
        ),
      ]
      for (const result of results) {
        if (atomic) expect(result).toEqual({ ok: true })
        else expect(result?.ok, JSON.stringify(result)).toBe(false)
      }
    }
  })

  it("names each preset and states its invariant in the failure", async () => {
    const store = makeStore(false)
    const cases = listDoubleRedeemCases({
      reset: () => store.reset(),
      runAction: () => store.redeem(),
      observe: () => store.state.redeemed,
    })
    expect(cases.map((c) => [c.id, c.category])).toEqual([
      ["concurrency/double-redeem", "concurrency"],
    ])
    const result = await cases[0]?.run()
    expect(result?.ok).toBe(false)
    if (result?.ok === false) {
      expect(result.observed).toContain("exactly one redeem succeeds")
      expect(result.observed).toContain("serial attempts")
      expect(result.fix).toContain("conditional update")
    }
    expect(cases[0]?.sources.join(" ")).toContain("CWE-362")
  })

  it("lists the idempotency preset's missing source as none with a reason", () => {
    const [c] = listIdempotencyKeyCases({
      reset: () => undefined,
      runAction: () => undefined,
      observe: () => 1,
    })
    expect(c?.sources.some((s) => s.startsWith("none: "))).toBe(true)
  })

  it("compares against one serial attempt when serial is first", async () => {
    const store = makeStore(true)
    const [c] = listRaceCases({
      reset: () => store.reset(),
      runAction: () => store.redeem(),
      observe: () => store.state.redeemed,
      serial: "first",
      n: 4,
    })
    expect(await c?.run()).toEqual({ ok: true })
  })

  it("reports a throwing reset as a failure and does not throw", async () => {
    const [c] = listRaceCases({
      reset: () => {
        throw new Error("db down")
      },
      runAction: () => undefined,
      observe: () => 1,
    })
    const result = await c?.run()
    expect(result?.ok).toBe(false)
    if (result?.ok === false) expect(result.observed).toContain("db down")
  })

  it("counts a refused attempt, thrown or returned, as part of the state and not as a crash", async () => {
    let n = 0
    const [c] = listRaceCases({
      reset: () => {
        n = 0
      },
      runAction: () => {
        n += 1
        throw new Error("refused")
      },
      observe: () => n,
      n: 3,
    })
    expect(await c?.run()).toEqual({ ok: true })
  })
})

describe("canonical", () => {
  it("gives equal text for equal states in any key order, and keeps bigint and Map distinct", () => {
    expect(formatCanonical({ b: 1, a: [2n] })).toBe(formatCanonical({ a: [2n], b: 1 }))
    expect(formatCanonical({ a: 1n })).not.toBe(formatCanonical({ a: 1 }))
    expect(formatCanonical(new Map([["a", 1]]))).toBe(formatCanonical(new Map([["a", 1]])))
    expect(formatCanonical(undefined)).not.toBe(formatCanonical(null))
  })
})
