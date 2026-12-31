---
"@maverickcer/internal-package-contract": minor
---

`DocsLinks` requests only what an allowlist lets through, since a pull request can add any URL to a document and CI
then requests it. Besides the local server it starts for the crawl, linkinator asks only https URLs on the default
port of a public domain name whose every resolved address is public, and each redirect target passes the same rule
before it is followed. An `http:` link, an IP address, `localhost`, a single-label name, a private or special-use
suffix (`.local`, `.internal`, `.home.arpa`, `.lan`, `.test`, `.example`, `.invalid`), another port, or a URL with
credentials is not requested, and the result names each one. The check calls linkinator's API, not its command.

To move: an `http:` link the check named can be written as `https:` where the site serves it. A link to a host on a
private network is not checked, so check it by hand.
