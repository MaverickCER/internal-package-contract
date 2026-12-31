// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The Chrome for Testing build the `Accessibility` check fetches when no Chrome is on the machine, and the SHA-256
// of each platform's archive. Google publishes no checksum for these archives, so the table holds the hashes this
// package measured when it pinned the build: two downloads per platform on separate days, equal each time, each
// matching the MD5 the storage server reports. A download matches "the sha256 IPC recorded when it pinned Chrome
// 158.0.8127.88"; it is not a signature from Google. The build is the one puppeteer-core pins
// (`PUPPETEER_REVISIONS.chrome`), and test/chrome-fetch.test.ts fails when the two differ.

/** The pinned build. */
export const CHROME_BUILD = "158.0.8127.88"

/** The SHA-256 of each platform's archive, keyed by `@puppeteer/browsers`' platform names. */
export const CHROME_SHA256 = Object.freeze({
  linux: "59e3b43f8b3aaa292238fbdcfb36a93127debd53e212510dcdc2cc8812b4b57e",
  linux_arm: "91669b5de79af808d498037dd974e4b09461776a1b5240b3bb656abd17e5d3ab",
  mac: "4529a2bdbea10cf69f79b8b0ff43a5a23e8dc8b033da85cbe873afb81855579a",
  mac_arm: "6caf16b007aafaf6d4a4db252262be8ebbf0d91a2af005257e388996dbe463d6",
  win32: "b994ff42d7b4b6c90bf66e13d7f4653ee4bb88dd5677e08241c2f3f01a61e877",
  win64: "fda73ca9ffc7f02c5c85165cb472152540a76a7cecd8ec11314ea781e4454109",
})
