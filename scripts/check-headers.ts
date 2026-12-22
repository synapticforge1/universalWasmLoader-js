// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * The header gate (workspace letter H49, owner 2026-12-11 and 2026-12-22): every source committed
 * here says whose it is and under which licence, the shipped files too, because a clone or a
 * package redistributes each of them. Two comment lines, on top; only a `#!` line or the
 * `@ts-self-types` pragma may stand above them.
 *
 * Read: every `.js` / `.ts` / `.wat` (and their like) git tracks, or would track (a new file is
 * caught before its first commit). Not read: data and configuration (`.json`, `.yml`, `.md`), and
 * the generated `.wit` / `.wasm`, which `tests/PROVENANCE.md` and `licences.json` describe.
 *
 * ```sh
 * bun run headers          # the gate (in `bun run gate`)
 * bun run headers --fix    # add the lines where they are missing, then check
 * ```
 *
 * Its self-test is in `bun run gates:selftest`. Written on `node:` builtins only.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isEntry } from "./is-entry.ts";
import { foreignGitVars, gitEnv } from "./review-gate.ts";

export const HEADER = ["Copyright (c) 2026 Jon Marcum", "SPDX-License-Identifier: MIT"] as const;

/** Sources that cannot carry the lines, each with the reason. */
export const EXEMPT: Record<string, string> = {
  "tests/init_check.wat": "a stamped fixture the nine ports copy byte for byte (SPEC §7); tests/PROVENANCE.md covers it",
  "scripts/check-cmem.ts": "the workspace's tool, copied byte for byte (letter H38); licences.json records it",
};

/** The line-comment marker of a file this gate reads, or null for one it does not. */
export function marker(path: string): "//" | ";;" | null {
  if (Object.hasOwn(EXEMPT, path)) return null;
  if (/\.[cm]?[jt]sx?$/.test(path)) return "//";
  return path.endsWith(".wat") ? ";;" : null;
}

/** How many opening lines may stand above the header: a `#!` line, the `@ts-self-types` pragma. */
function above(lines: string[]): number {
  let n = 0;
  if (lines[n]?.startsWith("#!")) n++;
  if (/^\/\/ @ts-self-types=/.test(lines[n] ?? "")) n++;
  return n;
}

export function hasHeader(text: string, mark: string): boolean {
  const lines = text.split(/\r?\n/);
  const at = above(lines);
  return HEADER.every((h, i) => lines[at + i] === `${mark} ${h}`);
}

/** `text` with the header in its place; unchanged when it is there. */
export function withHeader(text: string, mark: string): string {
  if (hasHeader(text, mark)) return text;
  const lines = text.split("\n");
  lines.splice(above(lines), 0, ...HEADER.map((h) => `${mark} ${h}`));
  return lines.join("\n");
}

/** Check (or with `fix`, first repair) the sources of the git repository at `root`. */
export function check(root: string, fix = false): { files: string[]; problems: string[] } {
  const ls = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root, encoding: "utf8", env: gitEnv(), maxBuffer: 1 << 26, timeout: 60_000,
  });
  if (ls.status !== 0) return { files: [], problems: [`git ls-files failed: ${ls.stderr || ls.error?.message}`] };
  const files = [...new Set(ls.stdout.split("\0"))].filter((f) => marker(f) !== null && existsSync(join(root, f)));
  const problems = files.length === 0 ? ["no source file was read: the listing is broken"] : [];
  for (const f of files) {
    const mark = marker(f) as string;
    const text = readFileSync(join(root, f), "utf8");
    if (hasHeader(text, mark)) continue;
    if (fix) writeFileSync(join(root, f), withHeader(text, mark));
    else problems.push(`${f}: does not open with "${HEADER.join('" / "')}"`);
  }
  return { files, problems };
}

if (isEntry(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== "--fix")) {
    console.error("usage: bun run headers [--fix]");
    process.exit(2);
  }
  const foreign = foreignGitVars();
  if (foreign.length > 0) {
    console.error(`❌ header gate: ${foreign.join(", ")} is set: git would read another repository`);
    process.exit(1);
  }
  const root = fileURLToPath(new URL("..", import.meta.url));
  if (args.includes("--fix")) check(root, true);
  const { files, problems } = check(root);
  if (problems.length > 0) {
    for (const p of problems) console.error(`❌ header gate: ${p}`);
    console.error("`bun run headers --fix` adds the lines.");
    process.exit(1);
  }
  console.log(`✓ header gate: ${files.length} sources name their owner and licence; exempt: ${Object.keys(EXEMPT).join(", ")}`);
}
