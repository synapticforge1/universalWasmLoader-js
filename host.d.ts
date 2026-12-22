// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * Every call this loader makes to the system it runs on: reading a `file:` URL from disk and
 * fetching any other URL. See `host.js`.
 * @module
 */

/**
 * Read a `file:` URL from disk where the host has a file system (Node, Bun, Deno).
 *
 * @param url The URL to read.
 * @returns The file's bytes; `null` when the file does not exist; `undefined` when the URL is not
 *   a `file:` URL or the host has no file system (a browser), so the caller fetches it instead.
 *   Any other read error is thrown.
 */
export function readFileUrl(url: URL): Promise<Uint8Array<ArrayBuffer> | null | undefined>;

/**
 * The one network call: the runtime's own `fetch` with the caller's signal.
 *
 * @param url The URL to fetch.
 * @param signal Aborts the request; `null` for none.
 * @returns The response, whatever its status.
 */
export function fetchUrl(url: URL, signal: AbortSignal | null): Promise<Response>;

/**
 * Try this module's file operation on the machine it runs on (`host.js --self-check`). Writes one
 * small file in the system temp folder, reads it back, and removes it. No network request.
 *
 * @returns `ok` is false when any check failed; `lines` holds one line per check.
 */
export function selfCheck(): Promise<{ ok: boolean; lines: string[] }>;
