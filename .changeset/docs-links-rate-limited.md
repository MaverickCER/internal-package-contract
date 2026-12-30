---

    "@maverickcer/internal-package-contract": minor
    ---

    `DocsLinks` no longer passes a link that answered HTTP 429. A rate limit says nothing about whether the page exists,
    so the result is now "not verified" (code `rate-limited`), naming each URL. It does not fail the run, and fails in a
    release run (`IPC_RELEASE=1`).
