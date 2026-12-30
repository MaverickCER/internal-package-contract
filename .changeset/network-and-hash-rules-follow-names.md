---
"@maverickcer/internal-package-contract": minor
---

Breaking: `ipc/no-network` and `ipc/no-weak-hash` follow a name to what it is, so a rename or a detour no longer hides
one.

`ipc/no-network` also reports: `globalThis["fetch"]`, `const { fetch: f } = globalThis`, a variable that holds the global
object, and a cast; `createRequire()`, `module.require()` and `process.getBuiltinModule()`; a module named by a constant
or a template; a module at an `http(s)://` address; `inspector`, `WebTransport`, `RTCPeerConnection` and `importScripts`;
and the HTTP and socket packages such as `axios`, `got` and `node-fetch`. A type, such as `typeof fetch`, is no use.

`ipc/no-weak-hash` also reports: `crypto.hash`, `createSign`, `createVerify`, `sign`, `verify`, `pbkdf2`, `hkdf`, Web
Crypto's key functions and `Bun.CryptoHasher`; a function renamed on import or taken out of the module; an algorithm in
a constant or a template; and packages that compute only such a hash, such as `md5`.
