# review-process.md: this repo's slots in the review standard

Last verified: 2026-11-24. The standard is the workspace's, `../../workspace/cmem/review-process.md`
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

Each is a command; the number is re-derived on the day it is quoted (measured 2026-11-24, win-x64).

- `bun run gate`: green; **73 tests** in `tests/loader.test.js` on Bun (JavaScriptCore).
- The same 73 on V8: `bun run lts` (Node 22, 24, 26) and `bun run test:deno`.
- `bun run fixtures`: **12 fixtures match the stamp**. A review never changes them ([fixtures.md](fixtures.md)).
- `bun run surface --check` and `bun run compat`: the API surface and the floor since the last tag.
- `bun run npm:prove`: the tarball built, packed, installed and run (12 files); `bun run publish:dry`.
- By hand, not a gate: the browser run, 58 of the 73 ([open-work.md](open-work.md)).

## Slot: support matrix and platform notes

Not written yet: `cmem/platforms.md` is letter H37 (g) and H39, open ([open-work.md](open-work.md)).
What is tested today: win-x64 (the dev machine) on Bun, Node and Deno; linux-x64 by CI's runs.

## Slot: where the licence inventory and notices live

- No inventory file and no licence gate exist yet (the first licensing review's question).
- The project is MIT: `LICENSE` at the root, `"license": "MIT"` in `jsr.json` and in the built npm manifest.
- `LICENSE` ships in the npm tarball (`scripts/npm/build.ts`); it is NOT in `jsr.json`'s `publish.include`.
- The shipped package has no runtime dependency. Dev dependencies (`bun.lock`): Biome, `@types/node`, TypeScript.
- Non-code content that ships or is committed: the `tests/` fixtures (built by wasmtk), `math.wasm` / `math.wat`.

## Slot: which outputs can carry user facts

- The loader writes no file and makes no request the caller did not ask for: it fetches the `.wasm`
  and its `.wit` from the path or URL it was given, nothing else (the first privacy review confirms or refutes).
- **Error messages** carry the path or URL the caller passed, the export and parameter names, and
  the rejected value: a caller's path or argument value can reach the caller's logs.
- **The WASI shim** (`wasi.js`) forwards a guest's `fd_write` to the host console and gives the guest
  empty `environ` and `args`, host time and host randomness.
- No cache and no temp file at run time. The scripts write only the gitignored `dist/`, `.npm-src/`,
  `.compat/` and `.test-tmp/`.

## Slot: gate scripts (run locally; not reviews)

`bun run gate` (`check`, `lint`, `manifest`, `surface --check`, `fixtures`, `browser`, `test`), then
`compat:selftest`, `release:selftest`, `reviews:selftest`, `compat`, `npm:prove`, `publish:dry`, `lts`,
`test:deno`. Missing gates, named: a privacy and credential scan script, a vulnerability check
(`bun audit` is run by hand), a licence inventory against an allowlist, a memory size check.
Still to change for H37 (d) and (e): `scripts/release-record.ts` is the previous standard's record
check, and `ci.yml` / `publish.yml` still run tests ([open-work.md](open-work.md)).

## Slot: items that do not apply here, and why

- **Exploitable memory corruption**: pure JavaScript; no unsafe, FFI, Zig or C code.
- **Native library loading (loaders)**: this loader loads no native library; the engine is the runtime's own.
- **Archive extraction** (under path containment): the loader unpacks nothing.
- **Sandbox boundary (runtimes)**: APPLIES in this repo's form: `abi.js` and `wasi.js` read and write
  guest memory with guest-supplied pointers and lengths.
- **Cross-implementation agreement**: APPLIES: this is the reference the nine other loaders follow,
  through `SPEC.md` and the stamped fixtures.
- **Fuzzing**: APPLIES to `wit-parser.js` (text) and to the pointer / length handling in `abi.js`.
