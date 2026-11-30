# best-practices.md — METHOD, not findings

One bold rule, the incident that paid for it, and the origin tag. Post-mortems stay in their home
file. Rules this repo pays for itself are appended under § L with `[universal-wasm-loader]`, with
the next free number; numbers are never reused.

## § L This repo's own rules

- **L1 A bundle check cannot see a `node:` import the bundler stubs out; read the shipped SOURCE
  too.** Bun 1.4.3's browser target turned a top-level `import { readFile } from
  "node:fs/promises"` into `(() => ({}))`, so `check-browser.ts` passed a module that breaks in a
  page (2026-10-12, [bun-migration.md](bun-migration.md) § "Checks"). [universal-wasm-loader]
- **L2 A runtime claim nobody runs is a guess.** The README said "Node.js 18+" for every release up
  to 1.0.8; no test ran on Node, and Node's `fetch` rejects `file:` URLs, so every local load failed
  there (2026-10-12, fixed in 1.1.0). [universal-wasm-loader]
- **L3 When asked to check one failure, probe its whole class first, and measure before the fix
  is designed.** H29 asked what a `.wit` fetch failure does; the probe also served a MALFORMED
  `.wit` and found a parser that could not fail (an empty world, a dropped parameter, every unknown
  type read as `s32`) — a worse silent-wrong than the one asked about. The same day, "callback
  returns" measured seven silent coercions before a line was written, which fixed the rule's
  scope (the argument domains in reverse; Promises always refused). A local server with a request
  counter and status / stall routes is the cheap probe for any fetch path
  (2026-11-07, [spec-4.0.0.md](spec-4.0.0.md)). [universal-wasm-loader]
- **L4 Read a version from the artifact the runner will use, not from the copy on this
  machine.** `npm --version` through this machine's fnm Node 24 said 12.2.0 (its npm had been
  upgraded); the pinned Linux tarball the workflow downloads bundles **11.19.0** — found only
  because the install step was executed and the tarball's own `npm/package.json` read. The same
  day a tool pin was matched against two sources before use, and GitHub's release downloads
  answered 504 for minutes at a time: retry, and never skip the second source because the first
  was slow (2026-11-09, [overview.md](overview.md) § Release flow). [universal-wasm-loader]
- **L5 A scratch `npm install` needs its own `package.json`, or it writes into the nearest
  ancestor that has one.** Three consumer checks (1.1.2, 2.0.0, 2.0.1) ran `npm install` in a
  scratch folder with no `package.json`; npm walked up and added the package as a dependency of
  the owner's HOME folder's `package.json`, its lockfile and `node_modules` — found only when a
  check of the installed version looked in the scratch folder and found nothing. Undone with
  `npm uninstall` on the owner's word; the consumer folder now gets `{ "private": true }` first,
  and the check asserts where the package landed (2026-11-09). [universal-wasm-loader]

