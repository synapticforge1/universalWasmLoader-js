# platforms.md: the support matrix and platform notes

Summary: this loader is hand-written JavaScript, so what it computes is tested per ENGINE on one
machine, and only `host.js` is tested per operating system (workspace letter H39, owner
2026-11-19). Facts common to every project are in the workspace's
[platforms.md](../../../workspace/cmem/platforms.md). Last verified: 2026-11-30.

## Support matrix

| Platform | Status | Target name | Tested on |
| --- | --- | --- | --- |
| `win-x64` | tested | none: one package for every platform | dev machine |
| `win-arm64` | runtime | none | covered by the runtime and by `host.js` on Windows |
| `mac-x64` | pending | none | `host.js` not yet run on macOS |
| `mac-arm64` | pending | none | `host.js` not yet run on macOS |
| `linux-x64` | tested | none | dev machine, WSL |
| `linux-arm64` | runtime | none | covered by the runtime and by `host.js` on Linux |

- No build is published per platform: JSR and npm serve the same files to all six.
- `tested` here means: the full suite and `host.js --self-check` ran on that OS.
- A release claims a platform only through a `Tested on:` line (README, the Release page, the
  release's entry in [release.md](release.md)); the others read "not yet tested" (letter H37).

## Engines (what the loader computes is tested here, once per engine)

| Engine | Runtime | Status | Run by |
| --- | --- | --- | --- |
| JavaScriptCore | Bun 1.5.0 | tested | `bun run test` (in `bun run gate`) |
| V8 | Node 22, 24, 26 (every current LTS line; 22.18 is the floor) | tested | `bun run lts` |
| V8 | Deno 2.9.9 | tested | `bun run test:deno` |
| the browsers' own | Chrome, Edge, Firefox, Firefox ESR | by hand | not a gate ([open-work.md](open-work.md)) |

- Bun also stands for Safari (🔒 owner, 2026-10-26): both run JavaScriptCore. Bun's `fetch` is its
  own, so Safari's streaming-compile path is not exercised.
- Measured 2026-12-22 on win-x64: 151 of 151 on every row above the browsers.

## Linux distros

| Distro and version | libc | Status | Tested on |
| --- | --- | --- | --- |
| Ubuntu 26.04.1 LTS | glibc | tested, on Bun 1.5.0 only | dev machine, WSL |

- **glibc baseline (workspace: 2.28): unaffected.** The package is source only; no binary is built
  or shipped. Its floor is the runtime's own.
- Node and Deno are not installed in that WSL: V8 was not run on Linux. By the per-engine rule it
  does not have to be; say so on any line that names Linux.

## The host module

- `host.js` holds every call to the system: `readFileUrl` (a `file:` URL from disk, through
  `node:fs/promises`, imported only when a file is read) and `fetchUrl` (the runtime's `fetch`).
- **The gate:** `bun run host` (`scripts/check-host.ts`, in `bun run gate`) fails when any other
  shipped `.js` file imports a runtime module or uses `process`, `Deno`, `Bun`, `require(` or
  `fetch(`. Its checks are in `bun run gates:selftest`.
- **The self-check, on demand:** `bun host.js --self-check` (also `node`, `deno run -A`; `bun run
  host:selfcheck`). It writes one file in the system temp folder, reads it back, reads a missing
  file and a folder, removes what it wrote, and makes no network request.
- It runs on an OS when that machine is at hand, and again only when `host.js` or the pinned
  runtime changes; a release that changed neither carries the last result forward.
- The file is `host.js`, not the letter's `host.ts`: the package ships as written, with `.d.ts`
  files and no build step, and must load in a browser. 🔒 Owner, 2026-11-30 (letter H39): "since
  that is a javascript project that will pass that file to the host sysystem, we can leave it."

## Results (newest first; one line per run)

- 2026-12-22, `ecd17e0`, after the review: the same on both; on win-x64 also Node 22 / 24 / 26 and Deno 2.9.9.
- 2026-12-22, Bun 1.5.0: `host.js --self-check` passed and the suite 151 of 151, on win-x64 and on
  linux-x64 (Ubuntu 26.04.1 LTS under WSL).
- 2026-11-30, `host.js --self-check`: passed on win-x64 (Bun 1.4.5, Node 22, Deno 2.9.8) and on
  linux-x64 (Ubuntu 26.04.1 LTS under WSL, Bun 1.4.4). Suite on that Ubuntu, Bun 1.4.4: 151 of 151 (73 of 73 before the review).

## Where the platform tags are

- `scripts/is-entry.ts`: `[win-x64, win-arm64]`, paths compare without case.
- `scripts/release.ts`: `[win-x64, win-arm64]`, `bun` starts through a shell on Windows.
- The shipped code has no platform-specific setting: `host.js` asks the runtime, never the OS.

## Platform notes

### win-x64

- Run `compat`, `bump`, `lts` and `test:node` from PowerShell, not Git Bash: Git Bash's GNU tar
  reads a drive letter as a remote host, and it has no real `node` on PATH.
- A working file can hold CRLF where git holds LF, and git still calls it unmodified. `bump` and
  `release` refuse a shipped file in that state (`scripts/npm/digest.ts`, `driftFromGit`): the npm
  package must be built from the bytes the tag holds. Found 2026-11-30 on `LICENSE`.

### linux-x64

- CI's runner is `ubuntu-latest`; since 2026-11-30 it runs no test, only the publish steps.
