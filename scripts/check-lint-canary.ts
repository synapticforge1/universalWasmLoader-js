// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * The lint is not vacuous: `bun lint`, through this project's `bunfig.toml`, must report each rule
 * below, as an error, on the line built to break it. Run by `bun run lint` BEFORE the lint itself,
 * because it also refuses a Bun without the linter: there `bun lint` means the `lint` script of
 * package.json, which would start itself again without end (review of 2026-12-22).
 *
 * Why: a green lint cannot tell "clean" from "checking nothing", and one configuration edit can
 * turn every rule off (`biome migrate` proposed exactly that, 2026-10-13). Some of the rules are on
 * in Bun by itself; the others only `bunfig.toml` turns on, and go silent if it is not read.
 *
 * The idea is binaryang's `check-lint-canary.ts` (workspace letter C73). The code goes in through
 * standard input under a name in `scripts/`, so the configuration applies and no file is written.
 *
 * ```sh
 * bun scripts/check-lint-canary.ts
 * ```
 *
 * Written on `node:` builtins only.
 */
import { spawnSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isEntry } from "./is-entry.ts";

/** Each rule, and one line that breaks it. */
export const CANARIES: readonly (readonly [rule: string, code: string])[] = [
  // On in Bun by itself (the first as a warning, which bunfig.toml makes an error).
  ["@typescript-eslint/no-explicit-any", "export const a = (x: any): unknown => x;"],
  ["no-debugger", "export function d(): void { debugger; }"],
  ["no-var", "export function v(): number { var x = 1; return x; }"],
  ["prefer-const", "export function c(): number { let y = 2; return y; }"],
  // Only through bunfig.toml.
  ["eqeqeq", "export const e = (x: number): boolean => x == 1;"],
  ["require-await", "export async function w(): Promise<number> { return 1; }"],
  ["no-restricted-globals", "export const n = (x: number): boolean => isNaN(x);"],
  ["@typescript-eslint/no-empty-function", "export function f(): void {}"],
];

/** The rules that did not fire as errors on their line, given `bun lint --format json`'s output. */
export function silent(json: string): string[] {
  const files = JSON.parse(json) as { messages: { ruleId: string | null; severity: number; line: number }[] }[];
  const found = files.flatMap((f) => f.messages);
  return CANARIES.filter(([rule], i) => !found.some((m) => m.ruleId === rule && m.line === i + 1 && m.severity === 2)).map(([rule]) => rule);
}

/** Why a Bun of this version (`bun --version`; empty: no Bun answered) cannot lint, or null. */
export function tooOld(version: string): string | null {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  if (major > 1 || (major === 1 && minor >= 5)) return null;
  return `linting needs Bun 1.5.0 or later, which has \`bun lint\` built in; found ${version === "" ? "no Bun" : `Bun ${version}`}`;
}

/** Lint the canary with the configuration of the folder `root`; the problems, none = it works. */
export function check(root: string): string[] {
  // The Bun that runs this, or under Node and Deno the one on PATH.
  const bun = process.versions.bun === undefined ? "bun" : process.execPath;
  const version = process.versions.bun ?? (spawnSync(bun, ["--version"], { encoding: "utf8", timeout: 60_000 }).stdout ?? "").trim();
  const old = tooOld(version);
  if (old !== null) return [old];
  // `--no-script`: the linter itself, not the `lint` script of package.json, which runs this file.
  const r = spawnSync(bun, ["lint", "--no-script", "--format", "json", "--stdin", "--stdin-filename", "scripts/lint-canary.ts"], {
    cwd: root, encoding: "utf8", input: `${CANARIES.map(([, code]) => code).join("\n")}\n`, timeout: 60_000,
  });
  if (r.status !== 1) return [`bun lint on the canary: exit ${r.status}, expected 1: ${(r.stderr || r.stdout || r.error?.message || "").slice(0, 500)}`];
  return silent(r.stdout).map((rule) => `${rule} did not fire as an error on the line built to break it`);
}

if (isEntry(import.meta.url)) {
  const problems = check(fileURLToPath(new URL("..", import.meta.url)));
  if (problems.length > 0) {
    for (const p of problems) console.error(`❌ lint canary: ${p}`);
    process.exit(1);
  }
  console.log(`✓ lint canary: all ${CANARIES.length} rules fire through bunfig.toml`);
}
