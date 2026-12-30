// DocsLinks checks a redirect target against its allowlist before linkinator follows it (OWASP ASVS 5.0 1.3.6). This
// drives the real linkinator: a page on an allowed origin links to a path that redirects to a refused one, and the
// refused server must see no request. A linkinator release that stops calling the skip rule on redirect targets
// fails here.
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { LinkChecker } from "linkinator"
import { afterEach, describe, expect, it } from "vitest"
import { getLinkinatorOptions } from "../scripts/docs-links-args.mjs"

const SERVERS: Server[] = []
afterEach(async () => {
  await Promise.all(
    SERVERS.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))),
  )
})

/** Starts a server on 127.0.0.1 and returns its port. */
async function serve(handler: Parameters<typeof createServer>[1]): Promise<number> {
  const server = createServer(handler)
  SERVERS.push(server)
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()))
  return (server.address() as AddressInfo).port
}

describe("a redirect to a refused URL", () => {
  it.each([
    [
      "another port on the same host",
      (refusedPort: number) => `http://127.0.0.1:${String(refusedPort)}/secret`,
    ],
    ["a private address over https", () => "https://10.0.0.1/secret"],
    ["a loopback name", () => "https://localhost/secret"],
  ])("is not followed, and is named, when it points at %s", async (_label, target) => {
    const reached: string[] = []
    const refusedPort = await serve((request, response) => {
      reached.push(request.url ?? "")
      response.end("secret")
    })
    const location = target(refusedPort)
    const allowedPort = await serve((request, response) => {
      if (request.url === "/hop") {
        response.writeHead(302, { location })
        response.end()
        return
      }
      response.writeHead(200, { "content-type": "text/html" })
      response.end('<!doctype html><title>t</title><a href="/hop">hop</a>')
    })

    const refused: string[] = []
    // The start URL is the allowed origin, standing in for the local server linkinator starts for a crawl on disk.
    const result = await new LinkChecker().check(
      getLinkinatorOptions(
        { path: `http://127.0.0.1:${String(allowedPort)}/`, recurse: false },
        allowedPort,
        (href) => refused.push(href),
        async () => [{ address: "203.0.113.9", family: 4 }],
      ),
    )

    expect(refused).toContain(location)
    expect(reached).toEqual([])
    const hop = result.links.find((link) => link.url.endsWith("/hop"))
    expect(hop?.state).toBe("SKIPPED")
  })

  it("is followed without the allowlist, which shows the case above would catch a lost check", async () => {
    const reached: string[] = []
    const refusedPort = await serve((request, response) => {
      reached.push(request.url ?? "")
      response.end("secret")
    })
    const allowedPort = await serve((request, response) => {
      if (request.url === "/hop") {
        response.writeHead(302, { location: `http://127.0.0.1:${String(refusedPort)}/secret` })
        response.end()
        return
      }
      response.writeHead(200, { "content-type": "text/html" })
      response.end('<!doctype html><title>t</title><a href="/hop">hop</a>')
    })
    const options = getLinkinatorOptions(
      { path: `http://127.0.0.1:${String(allowedPort)}/`, recurse: false },
      allowedPort,
      () => undefined,
    )
    await new LinkChecker().check({ ...options, linksToSkip: async () => false })
    expect(reached.length).toBeGreaterThan(0)
  })
})
