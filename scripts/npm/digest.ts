// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * The digest of the built npm package (`dist/`), and the committed record of it, `npm-dist.sha256`.
 *
 * Why it exists: since 2026-11-30 CI only publishes (workspace letter H37 (e)); the npm tarball is
 * built, packed, installed and run LOCALLY (`bun run npm:prove`). What binds the bytes that were
 * proved here to the bytes CI publishes is this one line: `bun run bump` builds `dist/` for the new
 * version and commits its digest beside `jsr.json`; `bun run release` proves `dist/` and requires
 * the same digest; `publish.yml`'s npm job rebuilds `dist/` from the tagged commit and refuses to
 * publish unless it is byte-identical to the record. (Until then the workflow's own `checks` job
 * proved the tarball and handed the digest to the npm job.)
 *
 * The digest is exactly what this shell pipeline prints, so the workflow needs no script of ours
 * beside its publishing credential:
 *
 *   cd dist && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1
 *
 * ```sh
 * bun scripts/npm/digest.ts            # print the digest of dist/
 * bun scripts/npm/digest.ts --write    # record it in npm-dist.sha256
 * bun scripts/npm/digest.ts --check    # exit 1 unless dist/ matches the record
 * ```
 *
 * Written on `node:` builtins only.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isEntry } from "../is-entry.ts";
import { foreignGitVars, gitEnv } from "../review-gate.ts";

/** The committed record, at the repository root: one line, the digest and a newline. */
export const DIGEST_FILE = "npm-dist.sha256";

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** Every file under `dir`, as `./a/b` with forward slashes. */
function files(dir: string, prefix = "."): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, `${prefix}/${name}`));
    else out.push(`${prefix}/${name}`);
  }
  return out;
}

/** The digest of the built package in `dist`: the shell pipeline above, byte for byte. */
export function distDigest(dist: string): string {
  // `LC_ALL=C sort` orders by byte value: compare the UTF-8 bytes, not UTF-16 code units.
  const names = files(dist).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  if (names.length === 0) throw new Error(`${dist} holds no file: build it first (bun run npm:build)`);
  return sha256(names.map((n) => `${sha256(readFileSync(join(dist, n)))}  ${n}\n`).join(""));
}

/**
 * The shipped files whose bytes in the working tree are not the bytes git holds. git calls such a
 * file unmodified when only its line endings differ (a CRLF working copy of an `eol=lf` file), yet
 * `build.ts` copies the working bytes: on 2026-11-30 a CRLF `LICENSE` on the dev machine gave a
 * `dist/` whose digest no clean checkout could reproduce. The package must be built from what the
 * tag will hold, so a drifted file is a refusal, named. Fix: `git show HEAD:<file> > <file>`.
 */
export function driftFromGit(root: string): string[] {
  const jsr = JSON.parse(readFileSync(join(root, "jsr.json"), "utf8")) as { publish?: { include?: string[] } };
  const shipped = [...new Set([...(jsr.publish?.include ?? []), "LICENSE"])];
  const foreign = foreignGitVars();
  if (foreign.length > 0) throw new Error(`${foreign.join(", ")} is set: git would read another repository. Unset it and run again`);
  const git = (args: string[]) => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 60_000, env: gitEnv() });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(r.stderr ?? "").trim()}`);
    return r.stdout.trim();
  };
  return shipped.filter((f) => git(["hash-object", "--no-filters", "--", f]) !== git(["rev-parse", `HEAD:${f}`]));
}

/** The digest in the record at `root`, or why there is none. */
export function recordedDigest(root: string): { digest: string } | { refusal: string } {
  let text: string;
  try {
    text = readFileSync(join(root, DIGEST_FILE), "utf8");
  } catch {
    return { refusal: `${DIGEST_FILE} is missing` };
  }
  const digest = text.trim();
  return /^[0-9a-f]{64}$/.test(digest) ? { digest } : { refusal: `${DIGEST_FILE} does not hold one sha256 digest` };
}

/** Why `dist` does not match the record at `root`; `null` when it does. */
export function mismatch(root: string, dist: string): string | null {
  const drift = driftFromGit(root);
  if (drift.length > 0) return `the working copy of ${drift.join(", ")} is not what git holds (line endings?): dist/ was not built from the commit`;
  const record = recordedDigest(root);
  if ("refusal" in record) return record.refusal;
  const built = distDigest(dist);
  return built === record.digest ? null : `dist/ is ${built}, ${DIGEST_FILE} says ${record.digest}: not the package the bump recorded`;
}

/** Records the digest of `dist` at `root`; returns it. */
export function writeDigest(root: string, dist: string): string {
  const digest = distDigest(dist);
  writeFileSync(join(root, DIGEST_FILE), `${digest}\n`);
  return digest;
}

/** The command line; returns the exit code. */
export function main(root: string, args: readonly string[]): number {
  const dist = join(root, "dist");
  const unknown = args.filter((a) => a !== "--write" && a !== "--check");
  if (unknown.length > 0 || args.length > 1) {
    console.error(`❌ npm digest: expected nothing, --write or --check, got ${JSON.stringify(args)}`);
    return 1;
  }
  try {
    if (args[0] === "--write") {
      console.log(`${DIGEST_FILE} ← ${writeDigest(root, dist)}`);
    } else if (args[0] === "--check") {
      const why = mismatch(root, dist);
      if (why !== null) {
        console.error(`❌ npm digest: ${why}`);
        return 1;
      }
      console.log(`✓ dist/ matches ${DIGEST_FILE}`);
    } else {
      console.log(distDigest(dist));
    }
  } catch (e) {
    console.error(`❌ npm digest: ${(e as Error).message}`);
    return 1;
  }
  return 0;
}

if (isEntry(import.meta.url)) process.exit(main(fileURLToPath(new URL("../..", import.meta.url)), process.argv.slice(2)));
