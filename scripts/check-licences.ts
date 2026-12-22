// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * The licence gate (workspace review standard § 10: "the licence inventory against an allowlist"
 * is a gate, run locally). The inventory is `licences.json`, at the repository root:
 *
 *   - `allow`: the SPDX expressions a dependency may carry;
 *   - `packages`: every package name in `bun.lock`, with the SPDX expression READ FROM THE
 *     INSTALLED PACKAGE's own `package.json` (registry metadata can be wrong);
 *   - `shipped`: the statement of what the published package contains of others' work (nothing);
 *   - `nonCode`: each item of non-code or generated content, its origin and its licence basis.
 *
 * It fails when: a package in the lockfile has no entry (a NEW dependency: read its licence and
 * record it); an entry names a package the lockfile no longer has; an installed package's own
 * licence differs from its entry (a licence that CHANGED with a version bump); an entry's licence
 * is not in `allow`; or the shipped manifest gains a dependency. A package in the lockfile that
 * is not installed here (the other platforms' optional binaries) cannot be read: it is counted
 * and named as unread, and its entry is checked against `allow` only.
 *
 * Every dependency here is used at build and test time only; none ships.
 *
 * ```sh
 * bun run licences
 * ```
 *
 * Written on `node:` builtins only.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isEntry } from "./is-entry.ts";

export interface Inventory {
  allow: string[];
  packages: Record<string, string>;
  shipped: string;
  nonCode: Record<string, string>;
}

/** The package names in a `bun.lock` text: the keys of its `packages` object. */
export function lockedPackages(lock: string): string[] {
  const at = lock.indexOf('"packages": {');
  if (at < 0) throw new Error('bun.lock has no "packages" object');
  const names = [...lock.slice(at).matchAll(/^\s+"((?:@[^"/]+\/)?[^"/@]+)": \["/gm)].map((m) => m[1] as string);
  if (names.length === 0) throw new Error("bun.lock lists no package: the reading is broken, not the lockfile empty");
  return [...new Set(names)].sort();
}

/** The licence an installed package states for itself, or `null` when it is not installed. */
export function installedLicence(root: string, name: string): string | null {
  const file = join(root, "node_modules", ...name.split("/"), "package.json");
  if (!existsSync(file)) return null;
  const licence = (JSON.parse(readFileSync(file, "utf8")) as { license?: unknown }).license;
  return typeof licence === "string" && licence !== "" ? licence : "(none stated)";
}

/** Every problem, and the names that could not be read because they are not installed here. */
export function check(
  inventory: Inventory,
  locked: readonly string[],
  licenceOf: (name: string) => string | null,
  shippedManifest: Record<string, unknown>,
): { problems: string[]; unread: string[] } {
  const problems: string[] = [];
  const unread: string[] = [];
  const allow = new Set(inventory.allow);
  for (const name of locked) {
    const recorded = inventory.packages[name];
    if (recorded === undefined) {
      problems.push(`${name} is in bun.lock and not in licences.json: a new dependency. Read its licence from the installed package and record it`);
      continue;
    }
    if (!allow.has(recorded)) problems.push(`${name}: "${recorded}" is not in the allowed list (${inventory.allow.join(", ")})`);
    const actual = licenceOf(name);
    if (actual === null) unread.push(name);
    else if (actual !== recorded) problems.push(`${name}: the installed package says "${actual}", licences.json says "${recorded}": the licence changed, or the entry is wrong`);
  }
  for (const name of Object.keys(inventory.packages)) {
    if (!locked.includes(name)) problems.push(`${name} is in licences.json and no longer in bun.lock: remove the entry`);
  }
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies", "bundledDependencies", "bundleDependencies"]) {
    if (shippedManifest[field] !== undefined) problems.push(`the published manifest has "${field}": the package ships with a dependency, and licences.json says it has none`);
  }
  if (locked.length > 0 && unread.length === locked.length) problems.push("no package is installed (run bun install --frozen-lockfile): nothing could be read");
  return { problems, unread };
}

if (isEntry(import.meta.url)) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  let result: ReturnType<typeof check>;
  let locked: string[];
  try {
    const inventory = JSON.parse(readFileSync(join(root, "licences.json"), "utf8")) as Inventory;
    locked = lockedPackages(readFileSync(join(root, "bun.lock"), "utf8"));
    const { npmManifest } = await import("./npm/build.ts");
    const jsr = JSON.parse(readFileSync(join(root, "jsr.json"), "utf8"));
    result = check(inventory, locked, (name) => installedLicence(root, name), npmManifest(root, jsr));
  } catch (e) {
    console.error(`❌ licence gate: ${(e as Error).message}`);
    process.exit(1);
  }
  if (result.problems.length > 0) {
    for (const p of result.problems) console.error(`❌ licence gate: ${p}`);
    process.exit(1);
  }
  const read = locked.length - result.unread.length;
  console.log(`✓ licence gate: ${locked.length} packages in bun.lock, all recorded and allowed; ${read} read from the installed package, ${result.unread.length} not installed here (other platforms' binaries); the published package has no dependency`);
}
