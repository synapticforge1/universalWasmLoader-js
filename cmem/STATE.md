# STATE: universalWasmLoader-js

Updated: 2026-11-30, at the end of the session

## Version
- Released: 2.0.3 on 2026-11-10 (SPEC 4.0.1), on JSR and npm, the same bytes, both with provenance
- Working branch: review-2026-11-30 (local; review fixes land here). `main` = GitHub's `f677728`.

## Now
- Adopted this session: the final review standard (H37), the memory guide (H38), the host module
  (H39), the owner's four words (H44), the new fixtures stamp (C49); H41, H42, H43, H46 recorded.
- The shipped code changed: `host.js` holds the loader's two system calls. The package is 12 files
  on JSR, 14 on npm. Not released.
- CI only publishes now. Every gate and suite runs in `bun run release`. The changed workflow has
  not run on GitHub yet (open-work.md OW2).
- Bun 1.4.5 is the installed and pinned version.

## Review
- Run for: the next release (none scheduled)
- Position: first review in progress since 2026-11-30: basic reported, hardening running, then
  licensing, security, privacy; nothing triaged or fixed yet
- Open issues: 32 rows in `review-issues.md` (R1–R32), 12 of them closed; triage follows the fifth class
- Platforms passed: win-x64 and linux-x64 (Ubuntu under WSL, Bun only), the suite, 2026-11-30

## Next
1. "review": the five required reviews of the release as it would ship (open-work.md OW1).
2. Then a release: the first real run of the publish-only workflow (OW2).
3. macOS: `host.js --self-check` and the suite in a test clone (OW11).

## Waiting on owner
- Three SPEC readings (OW3) and the missing `s64` / `f32` parameter fixture (OW4).
- The Mac test machines for the `pending` platforms (platforms.md).

## Read next
- [open-work.md](open-work.md): the open items, by ID
- [review-process.md](review-process.md): before "review"
- [release.md](release.md): before a release; how it runs now
