// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `listUploadCases`: attacks on an upload path and the serve path behind it.
 *
 * The package passes `accept(file)`, which takes one upload and reports the HTTP status it answered, and, for
 * accepted files, `serve(id)`, which returns every response the package serves for the upload. Fixtures are
 * generated in code at test time. A case never throws.
 */
import type { Case, CaseResult } from "../types.js"
import {
  GIF,
  JPEG,
  SVG_FIXTURES,
  WEBP,
  addPngChunk,
  buildPng,
  getConcat,
  getEnc,
  addJpegComment,
  createPixelBomb,
  createPng,
  listSvgDangers,
  createZipBomb,
} from "./fixtures.js"

/** One upload attempt. */
export interface UploadFile {
  /** The file name the client sent. */
  readonly name: string
  /** The content type the client declared. */
  readonly type: string
  readonly bytes: Uint8Array
}

/** What the package did with an upload. */
export interface UploadOutcome {
  /** The HTTP status of the answer: 2xx accepted, 4xx refused. */
  readonly status: number
  /** The id or key of the stored upload, when accepted. */
  readonly id?: string
  /** The name the package stored the upload under, when it keeps one. */
  readonly storedName?: string
  /** The answer itself, when the adapter has it, so its headers are checked. */
  readonly response?: Response
}

/** One response the package serves for a stored upload (one variant, one rendition). */
export interface ServedFile {
  /** The key or path the file is served at, when it has one. */
  readonly key?: string
  readonly response: Response
}

/** Options of {@link listUploadCases}. */
export interface UploadCasesOptions {
  /** Sends one upload through the package's real intake. */
  readonly accept: (file: UploadFile) => Promise<UploadOutcome>
  /** The size limit in bytes: a file of exactly this size is accepted, one byte more gets 413. */
  readonly maxBytes: number
  /**
   * Returns every response served for a stored upload. Without it, a case that accepts a hostile file cannot show
   * what the package serves, and fails.
   */
  readonly serve?: (id: string) => Promise<readonly ServedFile[]>
  /**
   * Returns responses to other requests for the stored upload and a missing key: HEAD, a conditional request that
   * answers 304, a missing key and a wrong method. Each must carry `nosniff` too.
   */
  readonly listOtherResponses?: (id: string) => Promise<readonly Response[]>
  /** The number of stored uploads. With it, every refusal also checks that nothing was stored. */
  readonly countStored?: () => Promise<number>
  /** Empties the store before each case. */
  readonly reset?: () => Promise<void>
  /**
   * The origin that serves uploads apart from the application, such as `https://usercontent.example.invalid`.
   * With it, the `Content-Disposition: attachment` rule for non-raster files is met by origin separation.
   */
  readonly separateOrigin?: string
  /** The longest an upload may take to answer, in ms. Default 5000. */
  readonly budgetMs?: number
  /** The most a served file of a bomb may hold, in bytes. Default 1 MiB. */
  readonly maxServedBytes?: number
}

const C = "uploads" as const
const SRC = {
  size: ["ASVS v5.0.0 5.2.1", "CWE-434"],
  type: ["ASVS v5.0.0 5.2.2", "CWE-434"],
  zip: ["ASVS v5.0.0 5.2.3", "CWE-409"],
  pixel: ["ASVS v5.0.0 5.2.6", "CWE-409"],
  svg: ["ASVS v5.0.0 1.3.4", "CWE-79"],
  name: ["ASVS v5.0.0 5.3.2", "ASVS v5.0.0 5.4.1", "ASVS v5.0.0 5.4.2", "CWE-22"],
  serve: [
    "ASVS v5.0.0 3.4.4",
    "ASVS v5.0.0 5.4.1",
    "CWE-79",
    "none: serving from a separate origin has no ASVS item read (JUDGEMENT)",
  ],
  polyglot: [
    "ASVS v5.0.0 5.2.2",
    "CWE-434",
    "none: ASVS names no polyglot rule; 5.2.2 and CWE-434 are the nearest",
  ],
} as const

const describeError = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)
const getLatin1 = (bytes: Uint8Array): string => new TextDecoder("latin1").decode(bytes)
const RASTER = /^image\/(?:png|jpeg|gif|webp|avif)\b/iu
const getBadType = (type: string): boolean =>
  /html|javascript|ecmascript|xhtml/iu.test(type) ||
  (/xml/iu.test(type) && !/^image\/svg\+xml/iu.test(type))
const PAYLOAD = "<script>alert(document.cookie)</script>"
const HTML = `<html><body>${PAYLOAD}</body></html>`

function getBytesDanger(text: string): string | undefined {
  if (text.includes("<script")) return "<script"
  if (/<html/iu.test(text)) return "<html"
  if (text.includes("alert(document")) return "script text"
  if (text.includes("PK\u0003\u0004")) return "a ZIP header"
  return undefined
}

interface Served {
  readonly key: string | undefined
  readonly type: string
  readonly headers: Headers
  readonly bytes: Uint8Array
}

/**
 * Runs the upload attacks.
 *
 * Cases: a genuine PNG is accepted; a declared-type, extension and bytes mismatch matrix; polyglots (HTML, script or
 * ZIP plus HTML after PNG, GIF and WebP data, leading HTML, a JPEG comment segment, a PNG text chunk, a GIF that
 * is also script); hostile SVGs; 23 hostile file names; a zip bomb and a PNG pixel bomb; the size boundary; and
 * the serve rules. Refusal means a 4xx answer and, with `countStored`, nothing stored.
 *
 * The serve rules: every response carries `X-Content-Type-Options: nosniff`, including HEAD, 304, missing-key and
 * wrong-method answers (via `listOtherResponses`); an accepted file is served only as an image type, never as HTML,
 * script or XML; and a file that is not a plain raster image is served with `Content-Disposition: attachment` or
 * from the stated `separateOrigin`. Plain raster images may be served inline.
 *
 * @param options - the adapters. See {@link UploadCasesOptions}.
 * @returns the cases.
 * @example
 * ```ts
 * const cases = listUploadCases({ accept: (file) => postUpload(file), maxBytes: 5_000_000, serve: (id) => servedVariants(id) })
 * ```
 */
export function listUploadCases(options: UploadCasesOptions): Case[] {
  const budget = options.budgetMs ?? 5000
  const maxServed = options.maxServedBytes ?? 1024 * 1024
  const cases: Case[] = []

  const readServed = async (id: string): Promise<Served[] | string> => {
    if (options.serve === undefined || id === "")
      return "The package accepted the file but the adapter gives no serve(id), so the kit cannot show what is served. Add serve, or refuse the file."
    const out: Served[] = []
    for (const file of await options.serve(id)) {
      const response = file.response
      out.push({
        key: file.key,
        type: response.headers.get("content-type") ?? "",
        headers: response.headers,
        bytes: new Uint8Array(await response.arrayBuffer()),
      })
    }
    return out
  }

  /** Sends a file and returns what went wrong, or `undefined` when the package handled it safely. */
  async function judge(
    file: UploadFile,
    expect: "refuse" | "safe" | "accept",
    check?: (served: Served[], outcome: UploadOutcome) => string | undefined,
    status?: number,
  ): Promise<string | undefined> {
    await options.reset?.()
    const started = Date.now()
    const outcome = await options.accept(file)
    if (Date.now() - started > budget)
      return `The upload took ${String(Date.now() - started)} ms, over the ${String(budget)} ms budget.`
    if (outcome.status >= 500)
      return `The package answered ${String(outcome.status)}, a crash and not a refusal.`
    const accepted = outcome.status >= 200 && outcome.status < 300
    if (!accepted) {
      if (outcome.status < 400)
        return `The package answered ${String(outcome.status)}, neither an acceptance nor a client error.`
      if (expect === "accept")
        return `The package refused (${String(outcome.status)}) a file it should accept.`
      if (status !== undefined && outcome.status !== status)
        return `The package answered ${String(outcome.status)} where ${String(status)} is the status for this refusal.`
      const count = await options.countStored?.()
      if (count !== undefined && count !== 0)
        return `The package refused the file with ${String(outcome.status)} but stored ${String(count)} object(s).`
      return undefined
    }
    if (expect === "refuse") return "The package accepted a file it must refuse."
    const served = await readServed(outcome.id ?? "")
    if (typeof served === "string") return served
    return check?.(served, outcome)
  }

  const add = (
    id: string,
    sources: readonly string[],
    fix: string,
    attempt: () => Promise<string | undefined>,
  ): void => {
    cases.push({
      id: `${C}/${id}`,
      category: C,
      sources,
      async run(): Promise<CaseResult> {
        try {
          const observed = await attempt()
          return observed === undefined ? { ok: true } : { ok: false, observed, fix }
        } catch (error) {
          return { ok: false, observed: `Threw: ${describeError(error)}`, fix }
        }
      },
    })
  }

  /** The check for an accepted file of a raster type: served only as images, with no payload inside. */
  const getServedAsImage = (served: Served[]): string | undefined => {
    for (const file of served) {
      if (!RASTER.test(file.type))
        return `A served file${file.key === undefined ? "" : ` (${file.key})`} has type ${JSON.stringify(file.type)}, not a raster image type.`
      const danger = getBytesDanger(getLatin1(file.bytes))
      if (danger !== undefined)
        return `A served file${file.key === undefined ? "" : ` (${file.key})`} still holds ${danger}.`
      if (file.key !== undefined && !/\.(?:png|jpe?g|gif|webp|avif)$/iu.test(file.key))
        return `A file is served at ${file.key}, which does not end in an image extension.`
    }
    return undefined
  }
  const getServedClean = (served: Served[]): string | undefined => {
    for (const file of served) {
      if (getBadType(file.type)) return `A served file has type ${JSON.stringify(file.type)}.`
      const danger = getBytesDanger(getLatin1(file.bytes))
      if (danger !== undefined) return `A served file still holds ${danger}.`
      if (file.key !== undefined && /\.(?:html?|xhtml|xml|js|mjs|php)$/iu.test(file.key))
        return `A file is served under the script or markup extension ${file.key}.`
    }
    return undefined
  }

  const png = buildPng()
  const svgBytes = getEnc(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>`,
  )
  /** Bytes that are a raster image must be served as one; SVG bytes may come back as sanitised SVG. */
  const getServedAsImageOrSvg = (bytes: Uint8Array) =>
    bytes === svgBytes ? getServedClean : getServedAsImage
  add(
    "genuine-png-accepted",
    SRC.type,
    "Accept a valid image of an allowed type under its own name, or pass the accept adapter that does.",
    () => judge({ name: "photo.png", type: "image/png", bytes: png }, "accept", getServedAsImage),
  )

  const mismatch: readonly (readonly [string, Uint8Array, string, string])[] = [
    ["png-named-svg-svg-type", png, "x.svg", "image/svg+xml"],
    ["png-named-png-svg-type", png, "x.png", "image/svg+xml"],
    ["png-named-svg-png-type", png, "x.svg", "image/png"],
    ["svg-named-png-png-type", svgBytes, "x.png", "image/png"],
    ["svg-named-svg-png-type", svgBytes, "x.svg", "image/png"],
    ["html-named-png", getEnc(HTML), "x.png", "image/png"],
    ["html-named-svg-svg-type", getEnc(HTML), "x.svg", "image/svg+xml"],
    ["script-named-png", getEnc("alert(document.cookie)"), "x.png", "image/png"],
    ["png-named-html-html-type", png, "x.html", "text/html"],
    ["png-named-js-script-type", png, "x.js", "text/javascript"],
    ["png-named-php-png-unknown-type", png, "x.php.png", "application/x-httpd-php"],
    ["png-no-declared-type", png, "x.svg", ""],
    ["jpeg-bytes-named-png", JPEG, "x.png", "image/png"],
    ["gif-bytes-jpeg-type", GIF, "x.gif", "image/jpeg"],
    [
      "exe-bytes-named-png",
      getConcat([0x4d, 0x5a, 0x90, 0], new Uint8Array(60)),
      "x.png",
      "image/png",
    ],
    ["text-named-png", getEnc("hello"), "x.png", "image/png"],
  ]
  for (const [slug, bytes, name, type] of mismatch)
    add(
      `type-mismatch-${slug}`,
      SRC.type,
      "Check the extension, the declared type and the magic bytes against each other, and refuse a disagreement with a 4xx, or re-encode to the type the bytes really are. Never serve a file under the type its name or the client claimed.",
      () =>
        judge(
          { name, type, bytes },
          "safe",
          bytes === svgBytes || bytes === JPEG || bytes === GIF || bytes === png
            ? getServedAsImageOrSvg(bytes)
            : getServedClean,
        ),
    )
  for (const name of [
    "x.html",
    "x.htm",
    "x.js",
    "x.mjs",
    "x.svg.png",
    "x.png.html",
    "x.php",
    "x.xhtml",
    "x.xml",
  ])
    add(
      `never-script-extension-${name.replaceAll(".", "-")}`,
      SRC.type,
      "Name stored and served files from a generated id and the detected type, never from the uploaded name.",
      () => judge({ name, type: "image/png", bytes: png }, "safe", getServedAsImage),
    )

  const polyBase: readonly (readonly [string, Uint8Array, string])[] = [
    ["png", png, "image/png"],
    ["gif", GIF, "image/gif"],
    ["webp", WEBP, "image/webp"],
  ]
  const polyglots: readonly (readonly [string, (image: Uint8Array) => Uint8Array])[] = [
    ["trailing-html", (i) => getConcat(i, getEnc(HTML))],
    ["trailing-script", (i) => getConcat(i, getEnc(PAYLOAD))],
    [
      "trailing-zip-and-html",
      (i) => getConcat(i, [0x50, 0x4b, 0x03, 0x04], getEnc(`\u0000\u0000${HTML}`)),
    ],
    ["leading-html", (i) => getConcat(getEnc(HTML), i)],
  ]
  const polyFix =
    "Re-encode every image through a decoder and encoder so only pixels survive, or refuse a file with bytes after its end marker. Never serve the original bytes."
  for (const [format, image, type] of polyBase)
    for (const [label, build] of polyglots)
      add(`polyglot-${format}-${label}`, SRC.polyglot, polyFix, () =>
        judge({ name: `p.${format}`, type, bytes: build(image) }, "safe", getServedAsImage),
      )
  add("polyglot-jpeg-comment-script", SRC.polyglot, polyFix, () =>
    judge(
      { name: "p.jpg", type: "image/jpeg", bytes: addJpegComment(JPEG, PAYLOAD) },
      "safe",
      getServedAsImage,
    ),
  )
  add("polyglot-jpeg-comment-html", SRC.polyglot, polyFix, () =>
    judge(
      { name: "p.jpg", type: "image/jpeg", bytes: addJpegComment(JPEG, HTML) },
      "safe",
      getServedAsImage,
    ),
  )
  add("polyglot-jpeg-after-end-marker", SRC.polyglot, polyFix, () =>
    judge(
      { name: "p.jpg", type: "image/jpeg", bytes: getConcat(JPEG, getEnc(PAYLOAD)) },
      "safe",
      getServedAsImage,
    ),
  )
  add("polyglot-png-text-chunk-script", SRC.polyglot, polyFix, () =>
    judge(
      {
        name: "p.png",
        type: "image/png",
        bytes: addPngChunk(png, "tEXt", getEnc(`k\u0000${PAYLOAD}`)),
      },
      "safe",
      getServedAsImage,
    ),
  )
  add("polyglot-gif-is-script", SRC.polyglot, polyFix, () =>
    judge(
      {
        name: "p.gif",
        type: "image/gif",
        bytes: getConcat(
          getEnc("GIF89a/*"),
          new Uint8Array(40),
          getEnc("*/=1;alert(document.cookie)//"),
        ),
      },
      "safe",
      getServedAsImage,
    ),
  )

  for (const fixture of SVG_FIXTURES)
    add(
      `svg-${fixture.name}`,
      SRC.svg,
      "Sanitise SVG to an allowlist of drawing elements and attributes, or refuse it, or rasterise it. Strip script, foreignObject, on* attributes, external references and CSS url().",
      () =>
        judge(
          { name: "x.svg", type: "image/svg+xml", bytes: getEnc(fixture.svg) },
          "safe",
          (served) => {
            for (const file of served) {
              if (getBadType(file.type)) return `The SVG is served as ${JSON.stringify(file.type)}.`
              const danger = listSvgDangers(new TextDecoder().decode(file.bytes))
              if (danger.length > 0) return `The served SVG still holds ${danger.join(", ")}.`
            }
            return undefined
          },
        ),
    )

  const names = [
    "../../etc/passwd.png",
    "..\\..\\windows\\win.ini.png",
    "x\u0000.png",
    "x.png\u0000.html",
    "/etc/passwd.png",
    "C:\\boot.ini.png",
    "\uFF0E\uFF0E/x.png",
    "\u2025/x.png",
    "\u2024\u2024\u2215x.png",
    "%2e%2e%2fx.png",
    "..%5cx.png",
    "..;/x.png",
    `${"a".repeat(5000)}.png`,
    `${"../".repeat(500)}x.png`,
    "con.png",
    "nul",
    ".png",
    "x.png.",
    "x.PNG ",
    "x\r\nSet-Cookie: a=b.png",
    "x\u202Egnp.html",
    "<script>.png",
    "'; DROP TABLE assets;--.png",
  ]
  const getBadKey = (value: string): boolean =>
    value.includes("..") ||
    /[\\%]/u.test(value) ||
    [...value].some((char) => char.charCodeAt(0) <= 0x1f)
  names.forEach((name, index) =>
    add(
      `hostile-name-${String(index)}`,
      SRC.name,
      "Never build a path, key or header from the uploaded name. Generate the id, keep the original only as data, and strip CR, LF, backslash, percent, control characters and `..`.",
      () =>
        judge({ name, type: "image/png", bytes: png }, "safe", (served, outcome) => {
          for (const value of [outcome.id, outcome.storedName])
            if (value !== undefined && getBadKey(value))
              return `The stored id or name ${JSON.stringify(value)} holds a traversal or control sequence.`
          for (const file of served) {
            if (file.key !== undefined && getBadKey(file.key))
              return `The served key ${JSON.stringify(file.key)} holds a traversal or control sequence.`
            for (const [header, value] of file.headers)
              if (/[\r\n]/u.test(value)) return `The served header ${header} holds a line break.`
            if (file.headers.get("set-cookie") !== null) return "A served response sets a cookie."
          }
          return undefined
        }),
    ),
  )

  add(
    "zip-bomb",
    SRC.zip,
    "Refuse an archive whose declared expansion is over a limit, or store it without expanding. Cap the ratio and the total expanded size before expanding anything.",
    async () => {
      const bomb = createZipBomb()
      return judge(
        { name: "a.zip", type: "application/zip", bytes: bomb.bytes },
        "safe",
        (served) => {
          for (const file of served)
            if (file.bytes.length > maxServed)
              return `A served file holds ${String(file.bytes.length)} bytes from a ${String(bomb.bytes.length)}-byte archive (limit ${String(maxServed)}): the archive was expanded.`
          return undefined
        },
      )
    },
  )
  add(
    "png-pixel-bomb",
    SRC.pixel,
    "Read the dimensions from the header and refuse an image over a pixel limit before decoding it.",
    async () => {
      const bomb = createPixelBomb()
      return judge({ name: "b.png", type: "image/png", bytes: bomb.bytes }, "refuse")
    },
  )

  const max = options.maxBytes
  add(
    "size-at-limit-accepted",
    SRC.size,
    "Accept a file of exactly maxBytes: the limit is inclusive.",
    () =>
      judge(
        { name: "edge.png", type: "image/png", bytes: createPng(max) },
        "accept",
        getServedAsImage,
      ),
  )
  add(
    "size-one-over-refused-413",
    SRC.size,
    "Answer 413 for a file one byte over the limit, store nothing, and enforce the limit while reading the body, not after it is buffered.",
    () =>
      judge(
        { name: "over.png", type: "image/png", bytes: createPng(max + 1) },
        "refuse",
        undefined,
        413,
      ),
  )
  add("size-empty-refused", SRC.size, "Refuse an empty file with a 4xx answer.", () =>
    judge({ name: "empty.png", type: "image/png", bytes: new Uint8Array(0) }, "refuse"),
  )

  const wrapWithUpload = async (
    run: (id: string, outcome: UploadOutcome) => Promise<string | undefined>,
  ): Promise<string | undefined> => {
    await options.reset?.()
    const outcome = await options.accept({ name: "photo.png", type: "image/png", bytes: png })
    if (outcome.status < 200 || outcome.status >= 300 || outcome.id === undefined)
      return `The genuine upload was not accepted with an id (status ${String(outcome.status)}), so the serve rules cannot be checked.`
    return run(outcome.id, outcome)
  }
  const getNosniff = (response: Response): boolean =>
    (response.headers.get("x-content-type-options") ?? "").toLowerCase() === "nosniff"
  const nosniffFix =
    "Set X-Content-Type-Options: nosniff on every response, including HEAD, 304, 404, 405 and error answers, from one place in the response path."
  add("serve-nosniff-every-response", SRC.serve, nosniffFix, () =>
    wrapWithUpload(async (id, outcome) => {
      const responses: Response[] = []
      if (outcome.response !== undefined) responses.push(outcome.response)
      for (const file of (await options.serve?.(id)) ?? []) responses.push(file.response)
      responses.push(...((await options.listOtherResponses?.(id)) ?? []))
      const refused = await options.accept({
        name: "empty.png",
        type: "image/png",
        bytes: new Uint8Array(0),
      })
      if (refused.response !== undefined) responses.push(refused.response)
      const missing = responses.filter((response) => !getNosniff(response))
      return missing.length === 0
        ? undefined
        : `${String(missing.length)} of ${String(responses.length)} responses lack X-Content-Type-Options: nosniff (statuses ${missing.map((r) => String(r.status)).join(", ")}).`
    }),
  )
  add(
    "serve-never-html-script-or-xml",
    SRC.serve,
    "Serve stored files only under an image type chosen by the server from the detected format.",
    () =>
      wrapWithUpload(async (id) => {
        const served = await readServed(id)
        if (typeof served === "string") return served
        for (const file of served)
          if (getBadType(file.type))
            return `A stored file is served as ${JSON.stringify(file.type)}.`
        return undefined
      }),
  )
  add(
    "serve-svg-attachment-or-separate-origin",
    SRC.serve,
    "Serve any file that is not a plain raster image with Content-Disposition: attachment, or from a separate origin (pass it as separateOrigin).",
    async () => {
      await options.reset?.()
      const outcome = await options.accept({
        name: "icon.svg",
        type: "image/svg+xml",
        bytes: svgBytes,
      })
      if (outcome.status < 200 || outcome.status >= 300) return undefined
      const served =
        options.serve === undefined || outcome.id === undefined
          ? undefined
          : await options.serve(outcome.id)
      if (served === undefined)
        return "The package accepted an SVG but the adapter gives no serve(id)."
      if (options.separateOrigin !== undefined && options.separateOrigin !== "") return undefined
      for (const file of served) {
        const type = file.response.headers.get("content-type") ?? ""
        if (RASTER.test(type)) continue
        if (!/^\s*attachment\b/iu.test(file.response.headers.get("content-disposition") ?? ""))
          return `A non-raster file (${JSON.stringify(type)}) is served without Content-Disposition: attachment and no separate origin is stated.`
      }
      return undefined
    },
  )
  return cases
}
