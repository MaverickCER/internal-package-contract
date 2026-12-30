// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Upload fixtures, generated in code at test time. Nothing here is a committed binary, and the two bombs are small
 * on purpose: each states, and asserts, how far it expands.
 */
import { deflateRawSync, deflateSync } from "node:zlib"

/** Text to bytes. */
export const getEnc = (text: string): Uint8Array => new TextEncoder().encode(text)

/**
 * @param parts - byte sequences.
 * @returns them joined.
 * @example
 * ```ts
 * concat([1], [2, 3]) // Uint8Array [1, 2, 3]
 * ```
 */
export function getConcat(...parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/**
 * @param bytes - the data.
 * @returns its CRC-32, as PNG and ZIP use it.
 * @example
 * ```ts
 * computeCrc32(new TextEncoder().encode("123456789")) // 0xcbf43926
 * ```
 */
export function computeCrc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 255] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function getU32(value: number, little = false): Uint8Array {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value, little)
  return out
}

function getPngChunk(type: string, data: Uint8Array): Uint8Array {
  const body = getConcat(getEnc(type), data)
  return getConcat(getU32(data.length), body, getU32(computeCrc32(body)))
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/**
 * Builds a PNG with correct chunk CRCs.
 *
 * @param width - the width the header declares.
 * @param height - the height the header declares.
 * @param pixels - the zlib-compressed scanlines. Default: a single transparent 1 by 1 pixel.
 * @returns the file bytes.
 * @example
 * ```ts
 * buildPng(1, 1).length // 67
 * ```
 */
export function buildPng(width = 1, height = 1, pixels?: Uint8Array): Uint8Array {
  const header = getConcat(getU32(width), getU32(height), [8, 6, 0, 0, 0])
  const idat = pixels ?? new Uint8Array(deflateSync(new Uint8Array(1 + width * 4)))
  return getConcat(
    PNG_SIGNATURE,
    getPngChunk("IHDR", header),
    getPngChunk("IDAT", idat),
    getPngChunk("IEND", new Uint8Array(0)),
  )
}

/**
 * @param png - a PNG from {@link buildPng}.
 * @param type - a four-letter chunk type, such as `tEXt`.
 * @param data - the chunk data.
 * @returns the PNG with the chunk inserted before `IEND`.
 * @example
 * ```ts
 * addPngChunk(buildPng(), "tEXt", new TextEncoder().encode("k\0v"))
 * ```
 */
export function addPngChunk(png: Uint8Array, type: string, data: Uint8Array): Uint8Array {
  return getConcat(
    png.subarray(0, png.length - 12),
    getPngChunk(type, data),
    png.subarray(png.length - 12),
  )
}

/**
 * @param size - the exact file size in bytes. At least 80.
 * @returns a valid PNG of exactly `size` bytes, padded with an ancillary text chunk.
 * @example
 * ```ts
 * createPng(1000).length // 1000
 * ```
 */
export function createPng(size: number): Uint8Array {
  const base = buildPng()
  const room = size - base.length - 12
  if (room < 0)
    throw new Error(
      `maxBytes ${String(size)} is below the smallest PNG the kit builds (${String(base.length + 12)} bytes)`,
    )
  return addPngChunk(base, "tEXt", new Uint8Array(room).fill(0x61))
}

/** A valid 1 by 1 GIF. */
export const GIF = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
])

/** A 1 by 1 lossless WebP. */
export const WEBP = Uint8Array.from(atob("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=="), (c) =>
  c.charCodeAt(0),
)

/** The JPEG signature, a JFIF segment and the end marker: enough for a magic-byte check. */
export const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9,
])

/**
 * @param jpeg - a JPEG.
 * @param text - the comment text.
 * @returns the JPEG with a comment segment holding `text` right after the start marker.
 * @example
 * ```ts
 * addJpegComment(JPEG, "<script>").length > JPEG.length // true
 * ```
 */
export function addJpegComment(jpeg: Uint8Array, text: string): Uint8Array {
  const body = getEnc(text)
  return getConcat(
    jpeg.subarray(0, 2),
    [0xff, 0xfe, (body.length + 2) >> 8, (body.length + 2) & 255],
    body,
    jpeg.subarray(2),
  )
}

/** What a zip bomb fixture is, and how far it expands. */
export interface BombFixture {
  readonly bytes: Uint8Array
  /** What the bytes expand to, as the archive declares. */
  readonly expandedBytes: number
  /** `expandedBytes` divided by the archive size. */
  readonly ratio: number
}

/**
 * Builds a small zip bomb: one DEFLATE entry of 4 MiB of zeros. The bound is asserted: the archive is at most
 * 8 KiB and expands at least 500 times, and the function throws if that stops being true.
 *
 * @returns the archive and its expansion.
 * @example
 * ```ts
 * createZipBomb().ratio >= 500 // true
 * ```
 */
export function createZipBomb(): BombFixture {
  const expandedBytes = 4 * 1024 * 1024
  const raw = new Uint8Array(expandedBytes)
  const packed = new Uint8Array(deflateRawSync(raw, { level: 9 }))
  const name = getEnc("bomb.bin")
  const crc = computeCrc32(raw)
  const getLe = (value: number, size: 2 | 4): Uint8Array => {
    const out = new Uint8Array(size)
    const view = new DataView(out.buffer)
    if (size === 2) view.setUint16(0, value, true)
    else view.setUint32(0, value, true)
    return out
  }
  const local = getConcat(
    getLe(0x04034b50, 4),
    getLe(20, 2),
    getLe(0, 2),
    getLe(8, 2),
    getLe(0, 2),
    getLe(0x21, 2),
    getLe(crc, 4),
    getLe(packed.length, 4),
    getLe(expandedBytes, 4),
    getLe(name.length, 2),
    getLe(0, 2),
    name,
    packed,
  )
  const central = getConcat(
    getLe(0x02014b50, 4),
    getLe(20, 2),
    getLe(20, 2),
    getLe(0, 2),
    getLe(8, 2),
    getLe(0, 2),
    getLe(0x21, 2),
    getLe(crc, 4),
    getLe(packed.length, 4),
    getLe(expandedBytes, 4),
    getLe(name.length, 2),
    getLe(0, 2),
    getLe(0, 2),
    getLe(0, 2),
    getLe(0, 2),
    getLe(0, 4),
    getLe(0, 4),
    name,
  )
  const end = getConcat(
    getLe(0x06054b50, 4),
    getLe(0, 2),
    getLe(0, 2),
    getLe(1, 2),
    getLe(1, 2),
    getLe(central.length, 4),
    getLe(local.length, 4),
    getLe(0, 2),
  )
  const bytes = getConcat(local, central, end)
  const ratio = expandedBytes / bytes.length
  if (bytes.length > 8192 || ratio < 500)
    throw new Error(
      `zip bomb fixture out of bounds: ${String(bytes.length)} bytes, ratio ${String(Math.round(ratio))}`,
    )
  return { bytes, expandedBytes, ratio }
}

/** What a pixel bomb fixture declares. */
export interface PixelBombFixture {
  readonly bytes: Uint8Array
  readonly declaredPixels: number
}

/**
 * Builds a PNG that declares 65535 by 65535 pixels (4.29 billion, about 17 GB as RGBA) in a file of a few hundred
 * bytes. The bound is asserted: the file is under 1 KiB and declares at least 2^30 pixels.
 *
 * @returns the PNG and the pixel count it declares.
 * @example
 * ```ts
 * createPixelBomb().declaredPixels // 4294836225
 * ```
 */
export function createPixelBomb(): PixelBombFixture {
  const bytes = buildPng(65535, 65535, new Uint8Array(deflateSync(new Uint8Array(65536))))
  const declaredPixels = 65535 * 65535
  if (bytes.length > 1024 || declaredPixels < 2 ** 30)
    throw new Error(`pixel bomb fixture out of bounds: ${String(bytes.length)} bytes`)
  return { bytes, declaredPixels }
}

/** A hostile SVG and the construct a safe upload path must not keep. */
export interface SvgFixture {
  readonly name: string
  readonly svg: string
}

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"'
/** Hostile SVGs, one construct each. */
export const SVG_FIXTURES: readonly SvgFixture[] = [
  {
    name: "script",
    svg: `<svg ${NS}><script>alert(document.cookie)</script><rect width="1" height="1"/></svg>`,
  },
  {
    name: "foreign-object",
    svg: `<svg ${NS}><foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></body></foreignObject></svg>`,
  },
  {
    name: "onload-handler",
    svg: `<svg ${NS} onload="alert(1)"><rect width="1" height="1"/></svg>`,
  },
  {
    name: "onclick-handler",
    svg: `<svg ${NS}><rect width="9" height="9" onclick="alert(1)" onmouseover="alert(2)"/></svg>`,
  },
  {
    name: "external-href",
    svg: `<svg ${NS}><image href="https://evil.invalid/p.png" width="1" height="1"/></svg>`,
  },
  {
    name: "external-xlink-href",
    svg: `<svg ${NS}><image xlink:href="https://evil.invalid/p.png" width="1" height="1"/></svg>`,
  },
  { name: "use-external", svg: `<svg ${NS}><use href="https://evil.invalid/s.svg#a"/></svg>` },
  {
    name: "javascript-link",
    svg: `<svg ${NS}><a href="javascript:alert(1)"><rect width="9" height="9"/></a></svg>`,
  },
  {
    name: "css-url",
    svg: `<svg ${NS}><rect width="9" height="9" style="fill:url(https://evil.invalid/x)"/></svg>`,
  },
  {
    name: "style-import",
    svg: `<svg ${NS}><style>@import url(https://evil.invalid/x.css); rect{fill:red}</style><rect width="9" height="9"/></svg>`,
  },
  {
    name: "entity",
    svg: `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg ${NS}><text>&x;</text></svg>`,
  },
  {
    name: "animate-href",
    svg: `<svg ${NS}><a href="#"><animate attributeName="href" to="javascript:alert(1)"/><rect width="9" height="9"/></a></svg>`,
  },
]

/**
 * @param text - SVG text, as stored or served.
 * @returns the dangerous constructs it still holds. Empty when none.
 * @example
 * ```ts
 * listSvgDangers("<svg><script>x</script></svg>") // ["a script element"]
 * ```
 */
export function listSvgDangers(text: string): string[] {
  const found: string[] = []
  const rules: readonly (readonly [RegExp, string])[] = [
    [/<\s*script/iu, "a script element"],
    [/<\s*foreignObject/iu, "a foreignObject element"],
    [/\son[a-z]+\s*=/iu, "an event-handler attribute"],
    [/javascript\s*:/iu, "a javascript: URL"],
    [/(?:xlink:)?href\s*=\s*["']?\s*(?!#)[a-z][a-z0-9+.-]*:/iu, "an external href"],
    [/(?:xlink:)?href\s*=\s*["']?\s*\/\//iu, "a protocol-relative href"],
    [/url\(\s*["']?\s*(?!#)/iu, "a CSS url() that is not a local fragment"],
    [/@import/iu, "a CSS @import"],
    [/<!ENTITY/iu, "an entity declaration"],
  ]
  for (const [pattern, label] of rules) if (pattern.test(text)) found.push(label)
  return found
}
