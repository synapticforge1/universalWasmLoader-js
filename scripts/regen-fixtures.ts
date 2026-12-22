// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * Regenerate the reference fixtures from ONE `wasmtk modc` run and stamp them (workspace letter
 * H7 / divergence S4, 2026-10-12). This repo's `tests/` is the reference set every other loader
 * port copies byte for byte; `tests/fixtures.json` is the stamp they verify against.
 *
 * Usage (needs Deno: wasmtk is a Deno project):
 *
 * ```sh
 * bun scripts/regen-fixtures.ts <wasmtk-checkout>
 * ```
 *
 * The checkout must be CLEAN (no modified tracked file) so the stamped commit is exactly what
 * built the bytes. Use a scratch clone, never the sibling repo itself (Deno writes into the tree
 * it runs in). Each fixture is built from the checkout's own
 * `tests/module/bindgen_fixtures/<name>.ts`; `init_check` is hand-written WAT in this repo and is
 * stamped but not regenerated.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isEntry } from "./is-entry.ts";

/** The wasmtk-built fixtures, in the order the suite uses them. */
export const GENERATED = ["math_50", "booleans_50", "strings_50", "imports_50", "wasi_io_50"];
/** Fixtures written by hand in this repo (stamped, never regenerated). */
export const HAND_WRITTEN = ["init_check.wat", "init_check.wasm"];

export const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

function run(cmd: string, args: string[], cwd: string): string {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 26, timeout: 300000 });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} (exit ${r.status}): ${(r.stderr || r.stdout || r.error?.message || "").trim()}`);
  }
  return r.stdout.trim();
}

/**
 * Put the built files `names` from `from` into `to`, all or none as far as a script can: a tool
 * that exits 0 without writing one of its outputs must not leave `to` holding some new files and
 * some old. Every file is checked first (present, not empty); then all are copied beside their
 * targets under a temporary name; only then is each renamed over its target (a rename within one
 * folder replaces the file in one step). A failure before the renames removes the copies and
 * leaves `to` as it was. A failure DURING the renames (a target held open by another program)
 * puts back every file already replaced, from the `<name>.old` it was moved to, and removes the
 * copies, and removes any file that was not there before; if a file cannot be put back either,
 * the error names it, and its `.old` is left.
 */
export function install(from: string, to: string, names: string[]): void {
  const missing = names.filter((n) => !existsSync(join(from, n)) || statSync(join(from, n)).size === 0);
  if (missing.length > 0) throw new Error(`the build left no ${missing.join(", ")}: nothing was copied`);
  const staged = (n: string) => join(to, `${n}.new`);
  try {
    for (const n of names) copyFileSync(join(from, n), staged(n));
  } catch (e) {
    for (const n of names) rmSync(staged(n), { force: true });
    throw e;
  }
  const old = (n: string) => join(to, `${n}.old`);
  const moved: string[] = []; // targets moved aside to <name>.old, in order
  const created: string[] = []; // targets that did not exist before and were put in place
  try {
    for (const n of names) {
      const existed = existsSync(join(to, n));
      if (existed) {
        rmSync(old(n), { force: true });
        renameSync(join(to, n), old(n));
        moved.push(n);
      }
      renameSync(staged(n), join(to, n));
      if (!existed) created.push(n);
    }
  } catch (e) {
    const stuck: string[] = [];
    // A file that was not there before is taken away again: "as it was" means that too.
    for (const n of created) {
      try {
        rmSync(join(to, n), { force: true });
      } catch {
        stuck.push(`${n} (new, could not be removed)`);
      }
    }
    for (const n of moved) {
      try {
        rmSync(join(to, n), { force: true });
        renameSync(old(n), join(to, n));
      } catch {
        stuck.push(n);
      }
    }
    for (const n of names) rmSync(staged(n), { force: true });
    const reason = e instanceof Error ? e.message : String(e);
    const state = stuck.length === 0
      ? "every file was put back as it was"
      : `NOT put back: ${stuck.join(", ")}` +
        (stuck.some((s) => !s.endsWith("(new, could not be removed)"))
          ? " (a replaced file is beside its target as <name>.old)"
          : "");
    throw new Error(`the fixtures could not be replaced (${reason}); ${state}`, { cause: e });
  }
  for (const n of moved) rmSync(old(n), { force: true });
}

const isMain = isEntry(import.meta.url);
if (isMain) {
  const wasmtk = process.argv[2] ? resolve(process.argv[2]) : "";
  if (!wasmtk) {
    console.error("usage: bun scripts/regen-fixtures.ts <wasmtk-checkout>");
    process.exit(2);
  }
  const root = fileURLToPath(new URL("..", import.meta.url));
  const tests = join(root, "tests");

  const dirty = run("git", ["status", "--porcelain", "--untracked-files=no"], wasmtk);
  if (dirty !== "") {
    console.error(`the wasmtk checkout has modified tracked files; the stamp would lie:\n${dirty}`);
    process.exit(1);
  }
  const commit = run("git", ["rev-parse", "HEAD"], wasmtk);
  const describe = run("git", ["describe", "--tags", "--always"], wasmtk);
  const committed = run("git", ["log", "-1", "--format=%cI"], wasmtk);

  // Sources are stamped by git BLOB id at the commit: canonical whatever the checkout's line endings.
  const sources: Record<string, string> = {};
  // Built into a folder of its own and copied into the tracked tests/ only when EVERY fixture was
  // built: a failure midway used to leave tests/ holding a mix of new and old fixtures under a
  // stamp that matched neither.
  const out = mkdtempSync(join(tmpdir(), "uwl-fixtures-"));
  try {
    for (const name of GENERATED) {
      const src = `tests/module/bindgen_fixtures/${name}.ts`;
      sources[`${name}.ts`] = run("git", ["rev-parse", `${commit}:${src}`], wasmtk);
      run("deno", ["run", "-A", "--no-lock", "--config", "deno.json", "main.ts", "modc", src, "-n", join(out, `${name}.wasm`)], wasmtk);
      // modc also writes the intermediate <name>.wat; it is not part of the reference set.
      console.log(`built ${name}.wasm + ${name}.wit`);
    }
    install(out, tests, GENERATED.flatMap((name) => [`${name}.wasm`, `${name}.wit`]));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }

  const files: Record<string, string> = {};
  for (const name of GENERATED) for (const ext of ["wasm", "wit"]) files[`${name}.${ext}`] = sha256(join(tests, `${name}.${ext}`));
  for (const f of HAND_WRITTEN) files[f] = sha256(join(tests, f));

  const stamp = {
    $comment: "Reference fixtures for every universal-wasm-loader port: copy these bytes unmodified (SPEC §7) " +
      "and verify them against this file. Written by scripts/regen-fixtures.ts; do not edit by hand.",
    generator: {
      tool: "wasmtk modc",
      repository: "https://github.com/synapticforge1/wasmtk",
      commit,
      describe,
      committed,
      command: "deno run -A --no-lock --config deno.json main.ts modc tests/module/bindgen_fixtures/<name>.ts -n <name>.wasm",
    },
    sourcesAreGitBlobIds: true,
    sources,
    handWritten: HAND_WRITTEN,
    files,
  };
  writeFileSync(join(tests, "fixtures.json"), `${JSON.stringify(stamp, null, 2)}\n`);
  console.log(`tests/fixtures.json: ${Object.keys(files).length} files stamped from wasmtk ${describe}`);
}
