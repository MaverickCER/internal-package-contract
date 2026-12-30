// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { inflateRawSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import type { Case, CaseResult } from "../security/types.js"
import {
  GIF,
  JPEG,
  SVG_FIXTURES,
  WEBP,
  addPngChunk,
  buildPng,
  computeCrc32,
  getEnc,
  addJpegComment,
  createPixelBomb,
  createPng,
  listSvgDangers,
  createZipBomb,
} from "../security/uploads/fixtures.js"
import {
  listUploadCases,
  type UploadCasesOptions,
  type UploadFile,
  type UploadOutcome,
} from "../security/uploads/uploads.js"

async function runAll(cases: readonly Case[]): Promise<Record<string, CaseResult>> {
  const out: Record<string, CaseResult> = {}
  for (const c of cases) out[c.id] = await c.run()
  return out
}
const getFailing = (results: Record<string, CaseResult>): string[] =>
  Object.entries(results)
    .filter(([, r]) => !r.ok)
    .map(([id]) => id)

const MAX = 4096
interface Stored {
  readonly bytes: Uint8Array
  readonly type: string
  readonly key: string
}

const sniff = (b: Uint8Array): { type: string; ext: string; clean: Uint8Array } | undefined => {
  const getAt = (i: number): number => b[i] ?? 0
  if (getAt(0) === 0x89 && getAt(1) === 0x50 && getAt(2) === 0x4e && getAt(3) === 0x47)
    return { type: "image/png", ext: "png", clean: buildPng() }
  if (getAt(0) === 0x47 && getAt(1) === 0x49 && getAt(2) === 0x46)
    return { type: "image/gif", ext: "gif", clean: GIF }
  if (getAt(0) === 0xff && getAt(1) === 0xd8 && getAt(2) === 0xff)
    return { type: "image/jpeg", ext: "jpg", clean: JPEG }
  if (getAt(0) === 0x52 && getAt(1) === 0x49 && getAt(8) === 0x57 && getAt(9) === 0x45)
    return { type: "image/webp", ext: "webp", clean: WEBP }
  return undefined
}

/** A package fake. Secure: sniffs, cross-checks, re-encodes, names files itself, limits size and pixels. Flawed: trusts the client. */
function makePackage(
  flawed: boolean,
): UploadCasesOptions & { readonly store: Map<string, Stored> } {
  const store = new Map<string, Stored>()
  let counter = 0
  const getHeaders = (type: string): Record<string, string> =>
    flawed
      ? { "content-type": type }
      : { "content-type": type, "x-content-type-options": "nosniff" }
  return {
    store,
    maxBytes: MAX,
    reset: async () => {
      store.clear()
    },
    countStored: async () => store.size,
    async accept(file: UploadFile): Promise<UploadOutcome> {
      const refuse = (status: number): UploadOutcome => ({
        status,
        response: new Response("no", { status, headers: getHeaders("text/plain") }),
      })
      if (flawed) {
        const id = file.name
        store.set(id, { bytes: file.bytes, type: file.type, key: `/${file.name}` })
        return { status: 201, id, storedName: file.name }
      }
      if (file.bytes.length === 0) return refuse(400)
      if (file.bytes.length > MAX) return refuse(413)
      const found = sniff(file.bytes)
      const ext = /\.([a-z0-9]+)$/u.exec(file.name.trim().toLowerCase())?.[1]
      if (
        found === undefined ||
        ext === undefined ||
        (ext !== found.ext && !(ext === "jpeg" && found.ext === "jpg")) ||
        file.type !== found.type
      )
        return refuse(415)
      if (
        found.type === "image/png" &&
        new DataView(file.bytes.buffer, file.bytes.byteOffset).getUint32(16) *
          new DataView(file.bytes.buffer, file.bytes.byteOffset).getUint32(20) >
          50_000_000
      )
        return refuse(422)
      counter += 1
      const id = `u${String(counter)}`
      store.set(id, { bytes: found.clean, type: found.type, key: `/${id}.${found.ext}` })
      return { status: 201, id, storedName: `${id}.${found.ext}` }
    },
    async serve(id: string) {
      const item = store.get(id)
      return item === undefined
        ? []
        : [
            {
              key: item.key,
              response: new Response(item.bytes, { headers: getHeaders(item.type) }),
            },
          ]
    },
    async listOtherResponses() {
      return [
        new Response(null, { status: 200, headers: getHeaders("image/png") }),
        new Response("missing", { status: 404, headers: getHeaders("text/plain") }),
        new Response(null, { status: 405, headers: getHeaders("text/plain") }),
      ]
    },
  }
}

describe("listUploadCases", () => {
  it("passes every case on a package that sniffs, cross-checks, re-encodes and names files itself", async () => {
    const results = await runAll(listUploadCases(makePackage(false)))
    expect(getFailing(results)).toEqual([])
    expect(Object.keys(results).length).toBeGreaterThan(80)
  })

  it("fails the hostile-input cases on a package that trusts the client", async () => {
    const results = await runAll(listUploadCases(makePackage(true)))
    const bad = getFailing(results)
    expect(bad).toEqual(
      expect.arrayContaining([
        "uploads/type-mismatch-html-named-svg-svg-type",
        "uploads/polyglot-png-trailing-html",
        "uploads/svg-script",
        "uploads/svg-foreign-object",
        "uploads/hostile-name-0",
        "uploads/png-pixel-bomb",
        "uploads/size-one-over-refused-413",
        "uploads/size-empty-refused",
        "uploads/serve-nosniff-every-response",
      ]),
    )
    expect(results["uploads/genuine-png-accepted"]).toEqual({ ok: true })
  })

  it("fails a refusal that stored something, and a refusal with the wrong status for size", async () => {
    const pkg = makePackage(false)
    const leaky: UploadCasesOptions = {
      ...pkg,
      accept: async (file) => {
        const out = await pkg.accept(file)
        if (out.status >= 400) pkg.store.set("junk", { bytes: file.bytes, type: "", key: "/junk" })
        return out
      },
    }
    const results = await runAll(listUploadCases(leaky))
    const empty = results["uploads/size-empty-refused"]
    expect(empty?.ok).toBe(false)
    if (empty?.ok === false) expect(empty.observed).toContain("stored 1")
    const wrongStatus: UploadCasesOptions = {
      ...pkg,
      accept: async (file) => {
        const out = await pkg.accept(file)
        return out.status === 413 ? { status: 400 } : out
      },
    }
    const over = (await runAll(listUploadCases(wrongStatus)))["uploads/size-one-over-refused-413"]
    expect(over?.ok).toBe(false)
  })

  it("reports a throwing accept and a missing serve as failures, never as a throw", async () => {
    const throwing = await runAll(
      listUploadCases({
        accept: () => {
          throw new Error("disk full")
        },
        maxBytes: MAX,
      }),
    )
    const genuine = throwing["uploads/genuine-png-accepted"]
    expect(genuine?.ok).toBe(false)
    if (genuine?.ok === false) expect(genuine.observed).toContain("disk full")
    const noServe = makePackage(false)
    const results = await runAll(
      listUploadCases({
        accept: noServe.accept,
        maxBytes: MAX,
        ...(noServe.reset ? { reset: noServe.reset } : {}),
        ...(noServe.countStored ? { countStored: noServe.countStored } : {}),
      }),
    )
    const genuineNoServe = results["uploads/genuine-png-accepted"]
    expect(genuineNoServe?.ok).toBe(false)
    if (genuineNoServe?.ok === false) expect(genuineNoServe.observed).toContain("serve")
  })

  it("requires attachment or a separate origin for a served SVG", async () => {
    const base = makePackage(false)
    const getServing = (disposition: boolean): UploadCasesOptions => {
      const files = new Map<string, Uint8Array>()
      return {
        maxBytes: MAX,
        accept: async (file) =>
          file.type === "image/svg+xml"
            ? (files.set("s1", file.bytes), { status: 201, id: "s1" })
            : base.accept(file),
        serve: async (id) =>
          files.has(id)
            ? [
                {
                  key: "/s1.svg",
                  response: new Response(files.get(id), {
                    headers: {
                      "content-type": "image/svg+xml",
                      "x-content-type-options": "nosniff",
                      ...(disposition ? { "content-disposition": "attachment" } : {}),
                    },
                  }),
                },
              ]
            : (base.serve?.(id) ?? []),
      }
    }
    const rule = "uploads/serve-svg-attachment-or-separate-origin"
    expect((await runAll(listUploadCases(getServing(false))))[rule]?.ok).toBe(false)
    expect((await runAll(listUploadCases(getServing(true))))[rule]).toEqual({ ok: true })
    expect(
      (
        await runAll(
          listUploadCases({
            ...getServing(false),
            separateOrigin: "https://usercontent.example.invalid",
          }),
        )
      )[rule],
    ).toEqual({ ok: true })
  })

  it("every case names the uploads category and at least one source", () => {
    for (const c of listUploadCases(makePackage(false))) {
      expect(c.category).toBe("uploads")
      expect(c.sources.length).toBeGreaterThan(0)
    }
  })
})

describe("upload fixtures", () => {
  it("builds a zip bomb under 8 KiB that inflates to its declared 4 MiB, at a ratio of at least 500", () => {
    const bomb = createZipBomb()
    expect(bomb.bytes.length).toBeLessThan(8192)
    expect(bomb.ratio).toBeGreaterThanOrEqual(500)
    const view = new DataView(bomb.bytes.buffer, bomb.bytes.byteOffset)
    const compressed = view.getUint32(18, true)
    const nameLength = view.getUint16(26, true)
    const data = bomb.bytes.subarray(30 + nameLength, 30 + nameLength + compressed)
    expect(inflateRawSync(data).length).toBe(bomb.expandedBytes)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
  })

  it("builds a pixel bomb under 1 KiB that declares more than 2^30 pixels", () => {
    const bomb = createPixelBomb()
    const view = new DataView(bomb.bytes.buffer, bomb.bytes.byteOffset)
    expect(bomb.bytes.length).toBeLessThan(1024)
    expect(view.getUint32(16)).toBe(65535)
    expect(view.getUint32(20)).toBe(65535)
    expect(bomb.declaredPixels).toBeGreaterThan(2 ** 30)
  })

  it("computes CRC-32 as PNG does, builds PNGs of an exact size, and refuses a size below the smallest PNG", () => {
    expect(computeCrc32(getEnc("123456789"))).toBe(0xcbf43926)
    expect(createPng(1000).length).toBe(1000)
    expect(createPng(buildPng().length + 12).length).toBe(buildPng().length + 12)
    expect(() => createPng(10)).toThrow(/smallest PNG/u)
    expect(addPngChunk(buildPng(), "tEXt", getEnc("k\u0000v")).length).toBe(
      buildPng().length + 12 + 3,
    )
  })

  it("puts a JPEG comment segment right after the start marker", () => {
    const out = addJpegComment(JPEG, "<script>")
    expect([out[0], out[1], out[2], out[3]]).toEqual([0xff, 0xd8, 0xff, 0xfe])
    expect(out.length).toBe(JPEG.length + 4 + 8)
  })

  it("flags every hostile SVG fixture and none of a benign one", () => {
    for (const fixture of SVG_FIXTURES)
      expect(listSvgDangers(fixture.svg), fixture.name).not.toEqual([])
    expect(
      listSvgDangers(
        '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1" fill="url(#a)"/><use href="#a"/></svg>',
      ),
    ).toEqual([])
  })
})
