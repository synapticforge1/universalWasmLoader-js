# review-process.md: this repo's slots in the review standard

Last verified: 2026-11-30. The standard is the workspace's, `../../workspace/cmem/review-process.md`
(final, 2026-11-17, letter H37): read it for the classes, their item lists, the boundary rules, the
loop and the severity floors. This file holds only what is this repo's (standard § 12). The process
this repo ran before it, with its findings ledger as it stood on 2026-11-13:
[archive/review-process-2026-11-13.md](archive/review-process-2026-11-13.md).

## The owner's words

"review" runs the five required classes (basic, hardening, licensing, security, privacy) through one
loop; "basic review", "hardening review", "licensing review", "security review", "privacy review"
and "efficiency review" run that class alone ([working-rules.md](working-rules.md) § Owner commands).

## Issues and the review record

- **`cmem/review-issues.md`**, git-ignored, holds every open finding, every rejected one with its
  reason, and the tracking IDs `R<n>`. It never reaches GitHub.
- **`Review complete: <commit>`**: one line in that file, written by the main agent only when a
  re-review came back empty in every class and the full suite passed; `Review complete: none` until then.
- Fixes are made on a local review branch, merged to `main` when the review is complete.
- A reviewer works in a folder under the main session's scratchpad; the main session deletes it
  when the round is triaged (Tooling rule 15). A reviewer never commits, pushes or releases.
- The brief is the class's item list word for word, plus the scope and the limits below.

## Slot: private-data paths (never given to a reviewer, never read by one)

- `cmem/local/`: machine facts.
- `.claude/`: per-machine settings.
- `cmem/review-issues.md`: a reviewer is given the items already reported, not the file.
- The workspace's `../../workspace/cmem/local/`.

The repo holds no client data. Reviewers reproduce on `tests/` fixtures or on inputs they build.

## Slot: reference results (a change is a finding until explained)

Each is a command; the number is re-derived on the day it is quoted (measured 2026-11-30, win-x64).

- `bun run gate`: green; **151 tests** in `tests/loader.test.js` on Bun (JavaScriptCore).
- The same 151 on V8: `bun run lts` (Node 22, 24, 26) and `bun run test:deno`.
- `bun run fixtures`: **12 fixtures match the stamp**. A review never changes them ([fixtures.md](fixtures.md)).
- `bun run surface --check` and `bun run compat`: the API surface and the floor since the last tag.
- `bun run npm:prove`: the tarball built, packed, installed and run (14 files); `bun run publish:dry`.
- By hand, not a gate: the browser run, 58 of the 73 ([open-work.md](open-work.md)).

## Slot: support matrix and platform notes

[platforms.md](platforms.md): the matrix, the engines, the host module and its self-check.

## Slot: where the licence inventory and notices live

- [`licences.json`](../licences.json), at the repository root, is the inventory: every lockfile package with the SPDX
  expression its installed copy states, the allowed list, each item of non-code content. `bun run licences` checks it.
- The project is MIT: `LICENSE` at the root, `"license": "MIT"` in `jsr.json` and in the built npm manifest.
- `LICENSE` ships in BOTH packages since 2026-11-30 (`jsr.json` `publish.include`; `scripts/npm/build.ts`). JSR 2.0.3 and earlier shipped without it.
- The shipped package has no runtime dependency. Dev dependencies (`bun.lock`): Biome, `@types/node`, TypeScript.
- Non-code content that ships or is committed: the `tests/` fixtures (built by wasmtk; [`tests/PROVENANCE.md`](../tests/PROVENANCE.md)), `math.wasm` / `math.wat`.
- Every source opens with a copyright and an SPDX line (letter H49); `bun run headers` checks them.

## Slot: which outputs can carry user facts

- The loader writes no file and makes no request the caller did not ask for: it fetches the `.wasm`
  and its `.wit` from the path or URL it was given, nothing else (the first privacy review confirms or refutes).
- **Error messages** carry the path or URL the caller passed, the export and parameter names, and
  the rejected value: a caller's path or argument value can reach the caller's logs.
- **The WASI shim** (`wasi.js`) forwards a guest's `fd_write` to the host console and gives the guest
  empty `environ` and `args`, host time and host randomness.
- No cache and no temp file at run time. The scripts write only the gitignored `dist/`, `.npm-src/`,
  `.compat/` and `.test-tmp/`.
- **`host.js --self-check`**, only when a user runs it: one small file in the system temp folder,
  read back and removed; its report prints no path. No network request.

## Slot: gate scripts (run locally; not reviews)

`bun run release` runs them all before it pushes ([release.md](release.md) step 4):

- `review:gate` (`scripts/review-gate.ts`): the `Review complete:` record covers the candidate.
- `privacy` (`scripts/check-privacy.ts`): no private file tracked (this file's issues file,
  `cmem/local/`, `.claude/`, `CLAUDE.md`), no machine path, credential shape or personal address
  in any tracked file, nor in the commit messages since the last tag.
- `gate`: `check`, `lint`, `manifest`, `surface --check`, `fixtures`, `host`, `headers`, `browser`, `test`.
- `licences` (`scripts/check-licences.ts` on `licences.json`): every lockfile package recorded, allowed, and as the installed package states.
- `host.js --self-check`, then `gates:selftest`, `compat:selftest`, `release:selftest`: each gate shown able to fail.
- `compat --release`, `npm:prove`, the npm digest check, `publish:dry`, `cmem`, `lts`, `test:deno`.

Missing gate, named: a vulnerability check (`bun audit` is run by hand; clean on 2026-11-30, 32 packages).
Review tooling (these scripts, `cmem/`) is outside release reviews
(standard § 10).

## Slot: items that do not apply here, and why

- **Exploitable memory corruption**: pure JavaScript; no unsafe, FFI, Zig or C code.
- **Native library loading (loaders)**: this loader loads no native library; the engine is the runtime's own.
- **Archive extraction** (under path containment): the loader unpacks nothing.
- **Sandbox boundary (runtimes)**: APPLIES in this repo's form: `abi.js` and `wasi.js` read and write
  guest memory with guest-supplied pointers and lengths.
- **Cross-implementation agreement**: APPLIES: this is the reference the nine other loaders follow,
  through `SPEC.md` and the stamped fixtures.
- **Fuzzing**: APPLIES to `wit-parser.js` (text) and to the pointer / length handling in `abi.js`.
