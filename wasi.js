// @ts-self-types="./wasi.d.ts"
// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * Minimal WASI Preview 1 shim (SPEC §10).
 *
 * Lets I/O-using *library* modules — e.g. a `wasmtk modc` library that calls
 * `console.log` (which lowers to `fd_write`) — instantiate in a host that has no
 * native WASI (notably the browser). It covers the small subset such libraries
 * commonly import; anything outside the subset surfaces as a normal
 * missing-import error at instantiation, which documents the gap rather than
 * hiding it. A pure-compute library imports none of this and is unaffected.
 *
 * @module
 */

const _dec = new TextDecoder();
const ERRNO_SUCCESS = 0;
/** WASI `badf`: the descriptor is not open. */
const ERRNO_BADF = 8;
/** WASI `fault`: a pointer or length outside the module's memory. */
const ERRNO_FAULT = 21;

/**
 * Build a minimal `wasi_snapshot_preview1` import object. The shim reads and
 * writes the module's linear memory through `memRef.current`, which the loader
 * sets to `instance.exports.memory` after instantiation (WASI calls only happen
 * at run time, by which point it is populated). `fd_write` routes stdout (fd 1)
 * to `console.log` and stderr (fd 2) to `console.error` — a sensible default for
 * a browser/host loader.
 *
 * @param {{ current: WebAssembly.Memory | null }} memRef
 * @returns {Record<string, (...args: never[]) => number>}
 */
export function buildWasiShim(memRef) {
  /** The module's memory; set by the loader after instantiation. */
  const memory = () => {
    if (memRef.current === null) {
      throw new Error(
        "wasmImport: a WASI call arrived before the module's memory was available " +
          "(the module exports no `memory`, or calls WASI from its start function)",
      );
    }
    return memRef.current;
  };
  const dv = () => new DataView(memory().buffer);
  const u8 = () => new Uint8Array(memory().buffer);
  /**
   * Whether the `n` bytes at the module's pointer `ptr` lie inside its memory. A pointer is the
   * module's own i32: read as unsigned, and never trusted (outside the memory the call answers
   * EFAULT; a raw `DataView` write would throw a RangeError that names nothing).
   * @param {number} ptr
   * @param {number} n
   */
  const inside = (ptr, n) => (ptr >>> 0) + n <= memory().buffer.byteLength;

  return {
    /**
     * fd_write(fd, iovs, iovs_len, nwritten) → errno.
     * @param {number} fd
     * @param {number} iovsPtr
     * @param {number} iovsLen
     * @param {number} nwrittenPtr
     */
    fd_write(fd, iovsPtr, iovsLen, nwrittenPtr) {
      // Only stdout and stderr exist here; any other descriptor is not open.
      if (fd !== 1 && fd !== 2) return ERRNO_BADF;
      const view = dv();
      const mem = u8();
      const size = mem.byteLength;
      // Every pointer and length is the module's: outside its memory they are EFAULT, never a
      // clamped or wrapped view. The total is bounded too, so a huge `iovsLen` naming one region
      // again and again cannot make the host build an unbounded string; the bound is the memory
      // size or 16 MiB, whichever is larger, so a small module that names one buffer several
      // times in one call (legal) is not refused.
      const most = Math.max(size, 1 << 24);
      /** @type {Uint8Array[]} */
      const chunks = [];
      let written = 0;
      const count = iovsLen >>> 0;
      for (let i = 0; i < count; i++) {
        const base = (iovsPtr >>> 0) + i * 8;
        if (base + 8 > size) return ERRNO_FAULT;
        const ptr = view.getUint32(base, true);
        const len = view.getUint32(base + 4, true);
        if (ptr + len > size) return ERRNO_FAULT;
        written += len;
        if (written > most) return ERRNO_FAULT;
        chunks.push(mem.subarray(ptr, ptr + len));
      }
      if ((nwrittenPtr >>> 0) + 4 > size) return ERRNO_FAULT;
      // A write of no bytes writes nothing: it must not print the newline console.log adds.
      if (written === 0) {
        view.setUint32(nwrittenPtr >>> 0, 0, true);
        return ERRNO_SUCCESS;
      }
      // Decoded as ONE byte sequence: a UTF-8 character may be split across two iovecs.
      const all = new Uint8Array(written);
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.byteLength;
      }
      // console.log/error append their own newline; drop one trailing newline.
      const out = _dec.decode(all).replace(/\n$/, "");
      if (typeof console !== "undefined") {
        if (fd === 2) console.error(out);
        else console.log(out);
      }
      view.setUint32(nwrittenPtr >>> 0, written, true);
      return ERRNO_SUCCESS;
    },

    /**
     * proc_exit(code) → never. A reactor library should not normally call this.
     * @param {number} code
     */
    proc_exit(code) {
      throw new Error(`wasm proc_exit(${code})`);
    },

    /**
     * random_get(buf, len) → errno. Fills [buf, buf+len) with random bytes.
     * @param {number} buf
     * @param {number} len
     */
    random_get(buf, len) {
      const mem = u8();
      const start = buf >>> 0;
      const n = len >>> 0;
      // Outside the memory: EFAULT, not success on a clamped (or empty) range.
      if (start + n > mem.byteLength) return ERRNO_FAULT;
      const target = mem.subarray(start, start + n);
      if (typeof crypto !== "undefined" && crypto.getRandomValues) {
        for (let off = 0; off < n; off += 65536) { // getRandomValues caps at 65536 bytes
          crypto.getRandomValues(
            target.subarray(off, Math.min(off + 65536, n)),
          );
        }
      } else {
        for (let i = 0; i < n; i++) target[i] = (Math.random() * 256) | 0;
      }
      return ERRNO_SUCCESS;
    },

    /**
     * clock_time_get(id, precision, time_ptr) → errno. Writes i64 ns since epoch.
     * @param {number} _id
     * @param {bigint} _precision an i64, so a BigInt on the JS side
     * @param {number} timePtr
     */
    clock_time_get(_id, _precision, timePtr) {
      if (!inside(timePtr, 8)) return ERRNO_FAULT;
      dv().setBigInt64(timePtr >>> 0, BigInt(Date.now()) * 1000000n, true);
      return ERRNO_SUCCESS;
    },

    /**
     * @param {number} countPtr
     * @param {number} sizePtr
     */
    environ_sizes_get(countPtr, sizePtr) {
      if (!inside(countPtr, 4) || !inside(sizePtr, 4)) return ERRNO_FAULT;
      const view = dv();
      view.setInt32(countPtr >>> 0, 0, true);
      view.setInt32(sizePtr >>> 0, 0, true);
      return ERRNO_SUCCESS;
    },
    environ_get() {
      return ERRNO_SUCCESS;
    },
    /**
     * @param {number} countPtr
     * @param {number} sizePtr
     */
    args_sizes_get(countPtr, sizePtr) {
      if (!inside(countPtr, 4) || !inside(sizePtr, 4)) return ERRNO_FAULT;
      const view = dv();
      view.setInt32(countPtr >>> 0, 0, true);
      view.setInt32(sizePtr >>> 0, 0, true);
      return ERRNO_SUCCESS;
    },
    args_get() {
      return ERRNO_SUCCESS;
    },
    fd_close() {
      return ERRNO_SUCCESS;
    },
    fd_fdstat_get() {
      return ERRNO_SUCCESS;
    },
    /**
     * fd_seek(fd, offset, whence, newoffset_ptr) → errno.
     * @param {number} _fd
     * @param {bigint} _offset an i64, so a BigInt on the JS side
     * @param {number} _whence
     * @param {number} newOffsetPtr
     */
    fd_seek(_fd, _offset, _whence, newOffsetPtr) {
      if (!inside(newOffsetPtr, 8)) return ERRNO_FAULT;
      dv().setBigInt64(newOffsetPtr >>> 0, 0n, true);
      return ERRNO_SUCCESS;
    },
  };
}
