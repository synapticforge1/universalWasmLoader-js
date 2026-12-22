// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * Is a script the program being run, or only imported? Kept in one place because the plain
 * comparison of `import.meta.url` with `argv[1]` is wrong under Node through a symlink or junction:
 * Node resolves the link in `import.meta.url` and leaves `argv[1]` as typed, so the script did
 * nothing and exited 0 (review of 2026-11-13). The real paths are compared as well.
 *
 * ```ts
 * if (isEntry(import.meta.url)) process.exit(main(process.argv.slice(2)));
 * ```
 *
 * `scripts/github-release.ts` cannot import this: the release workflow fetches that one file alone.
 * Written on `node:` builtins only.
 */
import { realpathSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** The decision itself; `real` and `windows` are parameters so a self-test sees every branch. */
export function sameProgram(
  self: string,
  arg: string | undefined,
  real: (p: string) => string = realpathSync,
  windows: boolean = process.platform === "win32", // [win-x64, win-arm64] paths compare without case
): boolean {
  if (arg === undefined) return false;
  const norm = (p: string) => p.replace(/\\/g, "/");
  if (norm(self) === norm(arg)) return true;
  try {
    const [a, b] = [norm(real(self)), norm(real(arg))];
    return windows ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}

/** True when the module at `metaUrl` (its `import.meta.url`) is the program being run. */
export function isEntry(metaUrl: string): boolean {
  return sameProgram(fileURLToPath(metaUrl), process.argv[1]);
}
