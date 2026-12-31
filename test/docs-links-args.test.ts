// The options DocsLinks gives linkinator, and the allowlist each of its requests passes (OWASP ASVS 5.0 1.3.6 and
// 13.2.4): a document is untrusted input, so the crawl reaches only its own local server and public https hosts.
import { describe, expect, it } from "vitest"
import {
  getIsAllowedRequest,
  getIsSpecialAddress,
  getLinkinatorOptions,
} from "../scripts/docs-links-args.mjs"

const LOCAL = "http://127.0.0.1:4000"
/** A resolver that answers from a table, so no test asks a real DNS server. */
const getTable =
  (answers: Record<string, readonly { address: string; family: number }[]>) =>
  async (host: string) => {
    const found = answers[host]
    if (found === undefined) throw new Error(`ENOTFOUND ${host}`)
    return found
  }
const PUBLIC = [{ address: "140.82.112.3", family: 4 }]
const getOptions = (
  refused: string[] = [],
  resolve = getTable({ "github.com": PUBLIC, "www.npmjs.com": PUBLIC }),
) =>
  getLinkinatorOptions(
    { path: "README.md", recurse: true, markdown: true },
    4000,
    (href) => refused.push(href),
    resolve,
  )

describe("getLinkinatorOptions", () => {
  it("keeps the requested crawl and pins the local server's port", () => {
    expect(getOptions()).toMatchObject({
      path: "README.md",
      recurse: true,
      markdown: true,
      port: 4000,
    })
  })
  it("limits concurrency so a document with many GitHub links is not throttled", () => {
    expect(getOptions().concurrency).toBeLessThanOrEqual(5)
  })
  it("retries rate limits, retries server errors with jitter, and bounds every request", () => {
    const set = getOptions()
    expect(set.retry).toBe(true)
    expect(set.retryErrors).toBe(true)
    expect(set.retryErrorsCount).toBeGreaterThanOrEqual(3)
    expect(set.retryErrorsJitter).toBeGreaterThan(0)
    expect(set.timeout).toBeGreaterThan(0)
  })
  it("follows redirects by its own choice, and sends no header or credential", () => {
    const set = getOptions()
    expect(set.redirects).toBe("allow")
    expect(set.headers).toBeUndefined()
    expect(Object.keys(set).filter((key) => /auth|user|header|cookie/iu.test(key))).toEqual([])
  })
  it("is exactly the crawl followed by the rate-limit-safe options and the allowlist", () => {
    const { linksToSkip, ...rest } = getOptions()
    expect(rest).toEqual({
      path: "README.md",
      recurse: true,
      markdown: true,
      port: 4000,
      concurrency: 4,
      retry: true,
      retryErrors: true,
      retryErrorsCount: 3,
      retryErrorsJitter: 2000,
      timeout: 30_000,
      redirects: "allow",
    })
    expect(typeof linksToSkip).toBe("function")
  })
  it("checks #fragments on the built site's crawl only, never on the README crawl", () => {
    expect(getOptions().checkFragments).toBeUndefined()
    expect(getOptions().fragmentsToSkip).toBeUndefined()
    const site = getLinkinatorOptions({ path: "docs", recurse: true }, 4000, () => undefined)
    expect(site.checkFragments).toBe(true)
    expect(typeof site.fragmentsToSkip).toBe("function")
  })
  it("skips a #fragment on any page off the local server, where ids are often made by script", async () => {
    const site = getLinkinatorOptions({ path: "docs", recurse: true }, 4000, () => undefined)
    const skip = site.fragmentsToSkip as (fragment: string, url: string) => Promise<boolean>
    await expect(skip("install", `${LOCAL}/entry.html#install`)).resolves.toBe(false)
    await expect(skip("L42", "https://github.com/o/r/blob/main/a.ts#L42")).resolves.toBe(true)
    await expect(skip("x", "http://127.0.0.1:4001/a.html#x")).resolves.toBe(true)
    await expect(skip("x", "not a url")).resolves.toBe(true)
  })
  it("skips what the allowlist refuses, and names each refused URL", async () => {
    const refused: string[] = []
    const skip = getOptions(refused).linksToSkip as (href: string) => Promise<boolean>
    expect(await skip(`${LOCAL}/README.md`)).toBe(false)
    expect(await skip("https://github.com/o/r")).toBe(false)
    expect(await skip("http://169.254.169.254/latest/meta-data")).toBe(true)
    expect(await skip("https://localhost/admin")).toBe(true)
    expect(refused).toEqual(["http://169.254.169.254/latest/meta-data", "https://localhost/admin"])
  })
  it("leaves a scheme linkinator never requests to linkinator, without naming it", async () => {
    const refused: string[] = []
    const skip = getOptions(refused).linksToSkip as (href: string) => Promise<boolean>
    expect(await skip("mailto:a@example.org")).toBe(true)
    expect(refused).toEqual([])
  })
})

describe("the resolved addresses", () => {
  const skipWith = (answers: Record<string, readonly { address: string; family: number }[]>) => {
    const refused: string[] = []
    const skip = getOptions(refused, getTable(answers)).linksToSkip as (
      href: string,
    ) => Promise<boolean>
    return { refused, skip }
  }

  it("refuses a public-looking name that resolves to a private or special address, IPv4 or IPv6", async () => {
    const { refused, skip } = skipWith({
      "localtest.me": [{ address: "127.0.0.1", family: 4 }],
      "meta.example.org": [{ address: "169.254.169.254", family: 4 }],
      "v6.example.org": [{ address: "fd00::5", family: 6 }],
      "mapped.example.org": [{ address: "::ffff:10.0.0.1", family: 6 }],
      "mixed.example.org": [...PUBLIC, { address: "192.168.0.9", family: 4 }],
    })
    for (const host of [
      "localtest.me",
      "meta.example.org",
      "v6.example.org",
      "mapped.example.org",
      "mixed.example.org",
    ]) {
      expect(await skip(`https://${host}/x`), host).toBe(true)
    }
    expect(refused).toHaveLength(5)
  })
  it("requests a name whose every address is public", async () => {
    const { refused, skip } = skipWith({
      "github.com": [...PUBLIC, { address: "2606:50c0:8000::153", family: 6 }],
    })
    expect(await skip("https://github.com/o/r")).toBe(false)
    expect(refused).toEqual([])
  })
  it("leaves a name that does not resolve to linkinator, which reports it unreachable", async () => {
    const { refused, skip } = skipWith({})
    expect(await skip("https://gone.example.org/")).toBe(false)
    expect(refused).toEqual([])
  })
  it("skips a link found reachable earlier today without resolving it, and resolves any other", async () => {
    const asked: string[] = []
    const skip = getLinkinatorOptions(
      { path: "README.md", recurse: true },
      4000,
      () => undefined,
      async (host) => {
        asked.push(host)
        return PUBLIC
      },
      (href) => href === "https://github.com/known",
    ).linksToSkip as (href: string) => Promise<boolean>
    expect(await skip("https://github.com/known")).toBe(true)
    expect(await skip("https://github.com/other")).toBe(false)
    expect(asked).toStrictEqual(["github.com"])
  })
  it("names no scheme it leaves to linkinator, even one that holds https: later", async () => {
    const refused: string[] = []
    const skip = getOptions(refused).linksToSkip as (href: string) => Promise<boolean>
    expect(await skip("mailto:a@example.org?body=https://example.org")).toBe(true)
    expect(refused).toStrictEqual([])
  })
  it("never resolves the crawl's own local server", async () => {
    let asked = 0
    const refused: string[] = []
    const skip = getOptions(refused, async () => {
      asked += 1
      return PUBLIC
    }).linksToSkip as (href: string) => Promise<boolean>
    expect(await skip(`${LOCAL}/docs/index.html`)).toBe(false)
    expect(asked).toBe(0)
  })
  it("classes addresses by the IANA special-purpose ranges", () => {
    for (const address of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.2.1",
      "192.168.1.1",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
    ]) {
      expect(getIsSpecialAddress(address, 4), address).toBe(true)
    }
    for (const address of ["8.8.8.8", "140.82.112.3", "172.32.0.1", "100.128.0.1"]) {
      expect(getIsSpecialAddress(address, 4), address).toBe(false)
    }
    for (const address of [
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "ff02::1",
      "2001:db8::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(getIsSpecialAddress(address, 6), address).toBe(true)
    }
    expect(getIsSpecialAddress("2606:4700::1111", 6)).toBe(false)
  })
})

describe("getIsAllowedRequest", () => {
  it("lets through the crawl's own local server, and only on its port", () => {
    expect(getIsAllowedRequest(`${LOCAL}/docs/index.html`, LOCAL)).toBe(true)
    expect(getIsAllowedRequest("http://127.0.0.1:4001/x", LOCAL)).toBe(false)
    expect(getIsAllowedRequest("http://localhost:4000/x", LOCAL)).toBe(false)
  })
  it("lets through https on the default port of a public domain name", () => {
    for (const href of [
      "https://github.com/o/r#readme",
      "https://www.npmjs.com/package/x?activeTab=code",
      "https://example.com/",
      "https://docs.github.com:443/en",
      "https://GitHub.com./o",
    ]) {
      expect(getIsAllowedRequest(href, LOCAL), href).toBe(true)
    }
  })
  it("refuses another scheme, another port, or credentials in the URL", () => {
    for (const href of [
      "http://github.com/o/r",
      "ftp://example.com/x",
      "file:///etc/passwd",
      "https://github.com:8443/x",
      // secretlint's basic-auth rule treats "myusername" and "password" as placeholders, so this sample is not reported.
      "https://myusername:password@github.com/x",
      "https://token@github.com/x",
    ]) {
      expect(getIsAllowedRequest(href, LOCAL), href).toBe(false)
    }
  })
  it("refuses an IP address, IPv4 or IPv6, public or private", () => {
    for (const href of [
      "https://127.0.0.1/",
      "https://10.0.0.1/",
      "https://169.254.169.254/latest/meta-data",
      "https://192.168.1.1/",
      "https://8.8.8.8/",
      "https://[::1]/",
      "https://[fd00::1]/",
      "https://2130706433/",
      "https://0x7f000001/",
    ]) {
      expect(getIsAllowedRequest(href, LOCAL), href).toBe(false)
    }
  })
  it("refuses localhost, a single-label name, and private or special-use suffixes", () => {
    for (const href of [
      "https://localhost/",
      "https://app.localhost/",
      "https://intranet/",
      "https://printer.local/",
      "https://metadata.google.internal/",
      "https://router.home.arpa/",
      "https://nas.lan/",
      "https://site.test/",
      "https://x.invalid/",
      "https://x.example/",
    ]) {
      expect(getIsAllowedRequest(href, LOCAL), href).toBe(false)
    }
  })
  it("refuses a password with no user name, and a trailing dot that hides a private suffix", () => {
    expect(getIsAllowedRequest("https://:secret@example.org/", LOCAL)).toBe(false)
    expect(getIsAllowedRequest("https://printer.local./", LOCAL)).toBe(false)
    expect(getIsAllowedRequest("https://example.org./", LOCAL)).toBe(true)
  })
  it("takes a name for an IPv4 address only when it is all digits and dots", () => {
    expect(getIsAllowedRequest("https://1.example.org/", LOCAL)).toBe(true)
    expect(getIsAllowedRequest("https://example.com2/", LOCAL)).toBe(true)
  })
  it("refuses what is not a URL", () => {
    expect(getIsAllowedRequest("not a url", LOCAL)).toBe(false)
    expect(getIsAllowedRequest("", LOCAL)).toBe(false)
  })
})
