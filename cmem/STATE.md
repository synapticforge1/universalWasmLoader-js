# STATE: universalWasmLoader-js

Updated: 2026-11-30, at the end of the session

## Version
- Released: 2.0.3 on 2026-11-10 (SPEC 4.0.1), on JSR and npm, the same bytes, both with provenance
- Working branch: review-2026-11-30 (local; review fixes land here). `main` = GitHub's `f677728`.

## Now
- Adopted this session: the final review standard (H37), the memory guide (H38), the host module
  (H39), the owner's four words (H44), the new fixtures stamp (C49); H41, H42, H43, H46 recorded.
- The shipped code changed: `host.js` holds the loader's two system calls. The package is 13 files
  on JSR, 14 on npm. Not released.
- CI only publishes now. Every gate and suite runs in `bun run release`. The changed workflow has
  not run on GitHub yet (open-work.md OW2).
- Bun 1.4.5 is the installed and pinned version.

## Review
- Run for: the next release (none scheduled)
- Position: COMPLETE on 2026-11-30 at `4bb077f` (five classes, five re-reviews, the fifth empty
  in every class). The fixes are five commits on the local review branch, not pushed, not merged.
- Open issues: none accepted and unfixed. For the owner: R34, R36's SPEC sentence, R46, R48.
- Platforms passed: win-x64 (every gate; 115 tests on Bun, Node 22 / 24 / 26, Deno) and linux-x64
  (Ubuntu under WSL, Bun), 2026-11-30

## Next
1. The owner's "merge to main" for the review branch (open-work.md OW1).
2. Then a release: the first real run of the publish-only workflow (OW2).
3. macOS: `host.js --self-check` and the suite in a test clone (OW11).

## Waiting on owner
- "merge to main" for `review-2026-11-30`; the body cap (OW12), the GitHub settings (OW13), the
  licensor's name (OW14).
- Three SPEC readings (OW3) and the missing `s64` / `f32` parameter fixture (OW4).
- The Mac test machines for the `pending` platforms (platforms.md).

## Read next
- [open-work.md](open-work.md): the open items, by ID
- [review-process.md](review-process.md): before "review"
- [release.md](release.md): before a release; how it runs now
