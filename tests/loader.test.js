// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * Reference test suite for @jrmarcum/universal-wasm-loader.
 *
 * Written on `node:test` + `node:assert` so ONE file runs under every supported runtime
 * (Bun migration, 2026-10-12): never `bun:test` or `Deno.test`. No dependency at all: `@std/assert`
 * was dropped 2026-10-21 (owner: no `@std` that may disappear with Deno); `strictEqual` from
 * `node:assert/strict` is the same `Object.is` comparison.
 *
 *   bun run test        # bun test ./tests/loader.test.js  (the daily runner)
 *   bun run test:node   # node --test tests/loader.test.js
 *   bun run test:deno   # deno test --allow-read --allow-env --allow-net=127.0.0.1 --allow-write=.test-tmp tests/loader.test.js
 *
 * The 26 assertions of the pre-migration `run_tests.js`, as 24 tests: the concurrent-pool pair
 * and the acquire/release pair each stay in one test, because each pair is one sequence.
 * Since 2026-10-26: 28 tests (34 assertions), the four added loading over http (the fetch path).
 * Since 2026-11-07 (SPEC 4.0.0): 73 tests — the refusals of §2 (absent vs failed `.wit`, strict
 * parsing), §4 (host callbacks and their return values, typed-call arguments) and §11 (time
 * limit, abort).
 */
import { describe, it } from "node:test";
import {
  deepStrictEqual as assertDeepEquals,
  rejects as assertRejects,
  strictEqual as assertStrictEquals,
  throws as assertThrows,
} from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { wasmImport, createSingleton, InstancePool } from "../universal-wasm-loader.js";
import { parseWit } from "../wit-parser.js";
import { readFileUrl } from "../host.js";
import { buildWasiShim } from "../wasi.js";

/**
 * Remove a test's scratch folder, trying again for up to a second. On exFAT under Windows a folder can
 * still read as not empty just after its files are gone (ENOTEMPTY in 8 of 40 loaded runs, 2026-12-22;
 * none on NTFS). A loop, not the `maxRetries` option of `rm`: Bun 1.5.0 and Deno 2.9.9 ignore that.
 * @param {string} dir
 */
async function removeScratch(dir) {
  for (let left = 20; ; left--) {
    try {
      return await rm(dir, { recursive: true, force: true });
    } catch (e) {
      const code = /** @type {{ code?: string }} */ (e).code ?? "";
      if (left === 0 || !["ENOTEMPTY", "EBUSY", "EPERM"].includes(code)) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** @param {string} name */
const fixture = (name) => new URL(`./${name}`, import.meta.url);

/**
 * Serve `routes` on 127.0.0.1 for the length of `fn`, counting the requests per path: a body +
 * Content-Type answers 200, `{ status }` answers that status, `"stall"` never answers, any other
 * path is a 404. `http:` loads take the `fetch` path that a browser takes; `file:` loads never
 * reach it. A body route may ask for: `chunked` (no Content-Length), `gzip` (coded), `pieces`
 * (Content-Length, the body written in four pieces apart in time), `cutAt` (Content-Length of
 * the whole body, the connection destroyed after that many bytes).
 * @param {Record<string, { type: string, body: Uint8Array | string, chunked?: boolean, gzip?: boolean, pieces?: boolean, cutAt?: number } | { status: number } | "stall">} routes
 * @param {(base: string, hits: Map<string, number>) => Promise<void>} fn
 */
async function withServer(routes, fn) {
  /** @type {Map<string, number>} */
  const hits = new Map();
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    hits.set(path, (hits.get(path) ?? 0) + 1);
    const route = routes[path];
    if (route === "stall") return;
    if (!route) {
      res.writeHead(404).end();
      return;
    }
    if ("status" in route) {
      res.writeHead(route.status).end();
      return;
    }
    if ("gzip" in route && route.gzip) {
      // Content-Length is the CODED size (level 0: stored, so always larger than the body).
      const zipped = gzipSync(route.body, { level: 0 });
      res.writeHead(200, { "content-type": route.type, "content-encoding": "gzip", "content-length": zipped.byteLength });
      res.end(zipped);
      return;
    }
    if (("pieces" in route && route.pieces) || ("cutAt" in route && route.cutAt !== undefined)) {
      const body = typeof route.body === "string" ? new TextEncoder().encode(route.body) : route.body;
      res.writeHead(200, { "content-type": route.type, "content-length": body.byteLength });
      if (route.cutAt !== undefined) {
        res.write(body.subarray(0, route.cutAt), () => setTimeout(() => res.destroy(), 20));
        return;
      }
      const step = Math.max(1, Math.ceil(body.byteLength / 4));
      let at = 0;
      const next = () => {
        if (at >= body.byteLength) return void res.end();
        res.write(body.subarray(at, at + step));
        at += step;
        setTimeout(next, 10); // apart in time, so the client sees separate pieces
      };
      next();
      return;
    }
    if ("chunked" in route && route.chunked) {
      // No Content-Length: the size is known only by counting what arrives.
      res.writeHead(200, { "content-type": route.type });
      const body = typeof route.body === "string" ? new TextEncoder().encode(route.body) : route.body;
      const step = Math.max(1, Math.ceil(body.byteLength / 4));
      for (let at = 0; at < body.byteLength; at += step) res.write(body.subarray(at, at + step));
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": route.type }).end(route.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  try {
    await fn(`http://127.0.0.1:${port}`, hits);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  }
}

/** `math_50.wasm` served as application/wasm, with `wit` (if given) as its `.wit`. */
async function mathRoutes(/** @type {string} */ dir, /** @type {string | undefined} */ wit) {
  const body = await readFile(fixture("math_50.wasm"));
  /** @type {Record<string, { type: string, body: Uint8Array | string }>} */
  const routes = { [`/${dir}/math_50.wasm`]: { type: "application/wasm", body } };
  if (wit !== undefined) routes[`/${dir}/math_50.wit`] = { type: "text/plain", body: wit };
  return routes;
}

describe("math_50 — numeric round-trip", () => {
  it("add(3, 4) = 7", async () => {
    const { add } = await wasmImport(fixture("math_50.wasm"));
    assertStrictEquals(add(3, 4), 7);
  });
  it("multiply(2.5,4)=10", async () => {
    const { multiply } = await wasmImport(fixture("math_50.wasm"));
    assertStrictEquals(multiply(2.5, 4.0), 10.0);
  });
  it("square(5) = 25", async () => {
    const { square } = await wasmImport(fixture("math_50.wasm"));
    assertStrictEquals(square(5), 25);
  });
});

describe("booleans_50 — bool normalization", () => {
  it("isPositive(1.0) = true", async () => {
    const { isPositive } = await wasmImport(fixture("booleans_50.wasm"));
    assertStrictEquals(isPositive(1.0), true);
  });
  it("isPositive(-1.0) = false", async () => {
    const { isPositive } = await wasmImport(fixture("booleans_50.wasm"));
    assertStrictEquals(isPositive(-1.0), false);
  });
  it("inRange(5,0,10) = true", async () => {
    const { inRange } = await wasmImport(fixture("booleans_50.wasm"));
    assertStrictEquals(inRange(5.0, 0.0, 10.0), true);
  });
  it("inRange(11,0,10) = false", async () => {
    const { inRange } = await wasmImport(fixture("booleans_50.wasm"));
    assertStrictEquals(inRange(11.0, 0.0, 10.0), false);
  });
  it("isEven(4) = true", async () => {
    const { isEven } = await wasmImport(fixture("booleans_50.wasm"));
    assertStrictEquals(isEven(4), true);
  });
  it("isEven(3) = false", async () => {
    const { isEven } = await wasmImport(fixture("booleans_50.wasm"));
    assertStrictEquals(isEven(3), false);
  });
});

describe("strings_50 — string params + returns", () => {
  it('greet("World") = "Hello, World!"', async () => {
    const { greet } = await wasmImport(fixture("strings_50.wasm"));
    assertStrictEquals(greet("World"), "Hello, World!");
  });
  it('shout("hi") = "hihi"', async () => {
    const { shout } = await wasmImport(fixture("strings_50.wasm"));
    assertStrictEquals(shout("hi"), "hihi");
  });
  it('strLen("hello") = 5', async () => {
    const { strLen } = await wasmImport(fixture("strings_50.wasm"));
    assertStrictEquals(strLen("hello"), 5);
  });
});

describe("imports_50 — host import callbacks", () => {
  const callbacks = {
    envMul: (/** @type {number} */ a, /** @type {number} */ b) => a * b,
    envAdd: (/** @type {number} */ a, /** @type {number} */ b) => a + b,
  };
  it("scale(3.0, 4.0) = 12.0", async () => {
    const { scale } = await wasmImport(fixture("imports_50.wasm"), callbacks);
    assertStrictEquals(scale(3.0, 4.0), 12.0);
  });
  it("combine(10, 7) = 17", async () => {
    const { combine } = await wasmImport(fixture("imports_50.wasm"), callbacks);
    assertStrictEquals(combine(10, 7), 17);
  });
});

describe("SPEC §10 — _initialize called after instantiation", () => {
  // init_check.wasm has no .wit (raw-exports path); its `_initialize` sets a global
  // to 99 that `getValue` reads — so 99 proves the loader invoked `_initialize`.
  it("getValue() = 99 (proves _initialize ran)", async () => {
    const m = await wasmImport(fixture("init_check.wasm"));
    assertStrictEquals(m.getValue(), 99);
  });
});

describe("SPEC §10 — WASI-P1 shim lets an I/O library instantiate", () => {
  // wasi_io_50 is a `modc` library that calls console.log → imports fd_write.
  // Without the loader's WASI-P1 shim it would fail to instantiate (missing import).
  it("logAndDouble(21) = 42 (instantiated via WASI shim)", async () => {
    const { logAndDouble } = await wasmImport(fixture("wasi_io_50.wasm"));
    assertStrictEquals(logAndDouble(21), 42);
  });
});

describe("createSingleton — identity across calls", () => {
  const getMod = createSingleton(fixture("math_50.wasm"));
  it("singleton returns same instance", async () => {
    assertStrictEquals(await getMod(), await getMod());
  });
  it("singleton result: add(1,2)=3", async () => {
    const a = await getMod();
    assertStrictEquals(a.add(1, 2), 3);
  });
});

describe("createSingleton — bool normalization", () => {
  const getMod = createSingleton(fixture("booleans_50.wasm"));
  it("singleton: isEven(6)=true", async () => {
    const { isEven } = await getMod();
    assertStrictEquals(isEven(6), true);
  });
  it("singleton: isEven(7)=false", async () => {
    const { isEven } = await getMod();
    assertStrictEquals(isEven(7), false);
  });
});

describe("InstancePool — run() completes correctly", () => {
  const pool = new InstancePool(fixture("math_50.wasm"), {}, 2);
  it("pool.run add(10,5)=15", async () => {
    assertStrictEquals(await pool.run((m) => m.add(10, 5)), 15);
  });
  it("pool.run square(4)=16", async () => {
    assertStrictEquals(await pool.run((m) => m.square(4)), 16);
  });
});

describe("InstancePool — concurrent run() calls", () => {
  it("concurrent pool: isEven(4)=true, isEven(3)=false", async () => {
    const pool = new InstancePool(fixture("booleans_50.wasm"), {}, 2);
    const [a, b] = await Promise.all([
      pool.run((m) => m.isEven(4)),
      pool.run((m) => m.isEven(3)),
    ]);
    assertStrictEquals(a, true);
    assertStrictEquals(b, false);
  });
});

describe("http(s) — the fetch path", () => {
  it("a 404 on the .wasm names the status and the URL", async () => {
    await withServer({}, async (base, hits) => {
      await assertRejects(wasmImport(`${base}/missing.wasm`), {
        message: `wasmImport: HTTP 404 Not Found for ${base}/missing.wasm`,
      });
      assertStrictEquals(hits.get("/missing.wasm"), 1);
    });
  });
  it("application/wasm: add(3,4)=7, one request", async () => {
    const body = await readFile(fixture("math_50.wasm"));
    const wit = await readFile(fixture("math_50.wit"));
    const routes = {
      "/math_50.wasm": { type: "application/wasm", body },
      "/math_50.wit": { type: "text/plain", body: wit },
    };
    await withServer(routes, async (base, hits) => {
      const { add } = await wasmImport(`${base}/math_50.wasm`);
      assertStrictEquals(add(3, 4), 7);
      assertStrictEquals(hits.get("/math_50.wasm"), 1);
    });
  });
  it("application/octet-stream: still loads, square(5)=25", async () => {
    const body = await readFile(fixture("math_50.wasm"));
    await withServer({ "/math_50.wasm": { type: "application/octet-stream", body } }, async (base, hits) => {
      const m = await wasmImport(`${base}/math_50.wasm`);
      assertStrictEquals(m.square(5), 25);
      assertStrictEquals(hits.get("/math_50.wasm"), 1);
    });
  });
  it("a module that does not compile is reported once, as a CompileError", async () => {
    const body = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0xff]);
    await withServer({ "/bad.wasm": { type: "application/wasm", body } }, async (base, hits) => {
      await assertRejects(wasmImport(`${base}/bad.wasm`), WebAssembly.CompileError);
      assertStrictEquals(hits.get("/bad.wasm"), 1);
    });
  });
});

describe("SPEC 4.0.0 §2 — only an ABSENT .wit means raw exports", () => {
  it("a .wit answering 410 is absent: raw exports, add(3,4)=7", async () => {
    const routes = { ...(await mathRoutes("gone")), "/gone/math_50.wit": { status: 410 } };
    await withServer(routes, async (base) => {
      const m = await wasmImport(`${base}/gone/math_50.wasm`);
      assertStrictEquals(m.add(3, 4), 7);
      assertStrictEquals(m.memory instanceof WebAssembly.Memory, true);
    });
  });
  it("a .wit answering 500 throws naming it; the .wasm is never fetched", async () => {
    const routes = { ...(await mathRoutes("e500")), "/e500/math_50.wit": { status: 500 } };
    await withServer(routes, async (base, hits) => {
      await assertRejects(wasmImport(`${base}/e500/math_50.wasm`), {
        message: `wasmImport: HTTP 500 Internal Server Error for ${base}/e500/math_50.wit`,
      });
      assertStrictEquals(hits.get("/e500/math_50.wasm"), undefined);
    });
  });
  it("a malformed .wit over http throws naming it; the .wasm is never fetched", async () => {
    await withServer(await mathRoutes("bad", "this is not WIT {{{"), async (base, hits) => {
      await assertRejects(wasmImport(`${base}/bad/math_50.wasm`), (/** @type {Error} */ e) =>
        e.message.startsWith(`wasmImport: invalid .wit ${base}/bad/math_50.wit: not a WIT world`));
      assertStrictEquals(hits.get("/bad/math_50.wasm"), undefined);
    });
  });
  it("a malformed .wit on disk throws naming it", async () => {
    // A gitignored folder in the repo, so `deno test` needs write access to that folder only.
    const scratch = fileURLToPath(new URL("../.test-tmp/", import.meta.url));
    await mkdir(scratch, { recursive: true });
    const dir = await mkdtemp(join(scratch, "uwl-wit-"));
    try {
      await copyFile(fixture("math_50.wasm"), join(dir, "math_50.wasm"));
      await writeFile(join(dir, "math_50.wit"), "world w { export add: func(a: s32 b: s32) -> s32; }");
      await assertRejects(wasmImport(pathToFileURL(join(dir, "math_50.wasm"))), (/** @type {Error} */ e) =>
        e.message.includes("invalid .wit") && e.message.includes('malformed parameter "a: s32 b: s32" in export add'));
    } finally {
      await removeScratch(dir);
    }
  });
  it("a WIT export the module does not export throws at load", async () => {
    const wit = "world m { export add: func(a: s32, b: s32) -> s32; export nope: func() -> s32; }";
    await withServer(await mathRoutes("extra", wit), async (base) => {
      await assertRejects(wasmImport(`${base}/extra/math_50.wasm`), {
        message: 'wasmImport: the .wit declares export the module does not export: nope (WIT "nope")',
      });
    });
  });
});

describe("SPEC 4.0.0 §2 — the WIT parser is strict", () => {
  it("parses wasmtk's subset, comments and a trailing comma", () => {
    const w = parseWit("// gen\npackage local:x-1;\nworld x-1 {\n  import env-mul: func(p0: f64, p1: f64,) -> f64;\n  export is-even: func(n: s32) -> bool;\n  export noop: func();\n}\n");
    assertDeepEquals(w, {
      packageName: "local:x-1",
      worldName: "x-1",
      imports: [{ name: "env-mul", tsName: "envMul", params: [{ name: "p0", type: "f64" }, { name: "p1", type: "f64" }], result: "f64" }],
      exports: [
        { name: "is-even", tsName: "isEven", params: [{ name: "n", type: "s32" }], result: "bool" },
        { name: "noop", tsName: "noop", params: [], result: null },
      ],
    });
  });
  /** @type {[string, string][]} */
  const bad = [
    ["", "not a WIT world: it is empty"],
    ["this is not WIT {{{", "not a WIT world"],
    ["world w { export add: func(a: s32) -> s99; }", 'unsupported WIT type "s99" in export add, result'],
    ["world w { export add: func(a: u32) -> s32; }", 'unsupported WIT type "u32" in export add, parameter a'],
    ["world w { export add: func(a: s32 b: s32) -> s32; }", 'malformed parameter "a: s32 b: s32" in export add'],
    ["world w { export add: func(a, b) -> s32; }", 'malformed parameter "a" in export add'],
    ["world w { export add: func(a: s32, a: s32) -> s32; }", 'duplicate parameter "a" in export add'],
    ["world w { export f: func(); export f: func(); }", "duplicate export f"],
    ["world w { export add: func() -> s32 }", "unterminated WIT statement"],
    ["world w { record point { x: s32 } }", "not a WIT world"],
    ["world w { use foo; }", "unsupported or malformed WIT statement: use foo"],
    ["world w { } world v { }", "not a WIT world"],
  ];
  for (const [src, message] of bad) {
    it(`refuses ${JSON.stringify(src) || '""'}`, () => {
      assertThrows(() => parseWit(src), (/** @type {Error} */ e) => e.message.startsWith(message));
    });
  }
});

describe("SPEC 4.0.0 §11 — fetch time limit and abort", () => {
  it("a .wit that never answers times out (timeoutMs: 200)", async () => {
    const routes = { ...(await mathRoutes("slow")), "/slow/math_50.wit": /** @type {const} */ ("stall") };
    await withServer(routes, async (base) => {
      await assertRejects(wasmImport(`${base}/slow/math_50.wasm`, {}, { timeoutMs: 200 }), {
        message: `wasmImport: timed out after 200 ms fetching ${base}/slow/math_50.wit`,
      });
    });
  });
  it("a .wasm that never answers times out (timeoutMs: 200), one request", async () => {
    await withServer({ "/slow2/math_50.wasm": "stall" }, async (base, hits) => {
      await assertRejects(wasmImport(`${base}/slow2/math_50.wasm`, {}, { timeoutMs: 200 }), {
        message: `wasmImport: timed out after 200 ms fetching ${base}/slow2/math_50.wasm`,
      });
      assertStrictEquals(hits.get("/slow2/math_50.wasm"), 1);
    });
  });
  it("an aborted signal rejects with its reason", async () => {
    await withServer({ "/ab/math_50.wasm": "stall" }, async (base) => {
      const ctl = new AbortController();
      const reason = new Error("caller gave up");
      setTimeout(() => ctl.abort(reason), 50);
      await assertRejects(wasmImport(`${base}/ab/math_50.wasm`, {}, { signal: ctl.signal, timeoutMs: 5000 }), reason);
    });
  });
  it("a refused connection names the URL", async () => {
    let base = "";
    // Only to learn a port that is free again once withServer returns.
    await withServer({}, (b) => {
      base = b;
      return Promise.resolve();
    });
    await assertRejects(wasmImport(`${base}/math_50.wasm`), (/** @type {Error} */ e) =>
      e.message.startsWith(`wasmImport: could not fetch ${base}/math_50.wit: `));
  });
  it("timeoutMs must be a positive number", async () => {
    for (const timeoutMs of [0, -1, Number.NaN, /** @type {any} */ ("30")]) {
      await assertRejects(wasmImport(fixture("math_50.wasm"), {}, { timeoutMs }), TypeError);
    }
    const { add } = await wasmImport(fixture("math_50.wasm"), {}, { timeoutMs: Number.POSITIVE_INFINITY });
    assertStrictEquals(add(1, 1), 2);
  });
});

describe("SPEC 4.1.0 §11.5 — the size limit of a fetched body", () => {
  /** `math_50.wasm` (115 bytes) under `/m/`, with no `.wit`: by Content-Length, or chunked. */
  const wasmRoute = async (/** @type {string} */ type, /** @type {boolean} */ chunked) => ({
    "/m/math_50.wasm": { type, body: await readFile(fixture("math_50.wasm")), chunked },
  });
  /** @type {[string, string, boolean][]} */
  const ways = [
    ["declared by Content-Length, streaming compile", "application/wasm", false],
    ["declared by Content-Length, read whole", "application/octet-stream", false],
    ["not declared (chunked), streaming compile", "application/wasm", true],
    ["not declared (chunked), read whole", "application/octet-stream", true],
  ];
  for (const [name, type, chunked] of ways) {
    it(`a .wasm one byte over maxBytes is refused, naming the URL and the limit; at the limit it loads (${name})`, async () => {
      await withServer(await wasmRoute(type, chunked), async (base, hits) => {
        await assertRejects(wasmImport(`${base}/m/math_50.wasm`, {}, { maxBytes: 114 }), {
          message: `wasmImport: ${base}/m/math_50.wasm is larger than the limit of 114 bytes (options.maxBytes)`,
        });
        assertStrictEquals(hits.get("/m/math_50.wasm"), 1); // one request, not retried
        const m = /** @type {any} */ (await wasmImport(`${base}/m/math_50.wasm`, {}, { maxBytes: 115 }));
        assertStrictEquals(m.add(3, 4), 7);
      });
    });
  }
  for (const chunked of [false, true]) {
    it(`a .wit over 1 MiB is refused whatever maxBytes says; the .wasm is never fetched (${chunked ? "chunked" : "Content-Length"})`, async () => {
      const wit = `// ${"x".repeat(2 ** 20)}\n${await readFile(fixture("math_50.wit"), "utf8")}`;
      const routes = { ...(await mathRoutes("w")), "/w/math_50.wit": { type: "text/plain", body: wit, chunked } };
      await withServer(routes, async (base, hits) => {
        await assertRejects(wasmImport(`${base}/w/math_50.wasm`, {}, { maxBytes: Number.POSITIVE_INFINITY }), {
          message: `wasmImport: ${base}/w/math_50.wit is larger than the limit of 1048576 bytes (the fixed limit for a .wit)`,
        });
        assertStrictEquals(hits.get("/w/math_50.wasm"), undefined);
      });
    });
  }
  it("a .wit of exactly 1 MiB loads", async () => {
    const real = await readFile(fixture("math_50.wit"), "utf8");
    const wit = `// ${"x".repeat(2 ** 20 - new TextEncoder().encode(real).byteLength - 4)}\n${real}`;
    assertStrictEquals(new TextEncoder().encode(wit).byteLength, 2 ** 20);
    await withServer(await mathRoutes("ok", wit), async (base) => {
      const m = /** @type {any} */ (await wasmImport(`${base}/ok/math_50.wasm`));
      assertStrictEquals(m.add(3, 4), 7);
    });
  });
  it("maxBytes: Infinity disables the limit; a local file has none", async () => {
    await withServer(await wasmRoute("application/wasm", true), async (base) => {
      const m = /** @type {any} */ (await wasmImport(`${base}/m/math_50.wasm`, {}, { maxBytes: Number.POSITIVE_INFINITY }));
      assertStrictEquals(m.add(3, 4), 7);
    });
    const { add } = await wasmImport(fixture("math_50.wasm"), {}, { maxBytes: 1 });
    assertStrictEquals(add(1, 1), 2);
  });
  for (const type of ["application/wasm", "application/octet-stream"]) {
    it(`a gzip body is judged by its DECODED size, not its Content-Length (${type})`, async () => {
      const body = await readFile(fixture("math_50.wasm"));
      // The coded size (gzip level 0) of this 115-byte module is larger than 115: a check of Content-Length
      // would refuse it at a limit of 115, where its decoded size loads.
      assertStrictEquals(gzipSync(body, { level: 0 }).byteLength > 115, true);
      await withServer({ "/z/math_50.wasm": { type, body, gzip: true } }, async (base) => {
        const m = /** @type {any} */ (await wasmImport(`${base}/z/math_50.wasm`, {}, { maxBytes: 115 }));
        assertStrictEquals(m.add(3, 4), 7);
        await assertRejects(wasmImport(`${base}/z/math_50.wasm`, {}, { maxBytes: 114 }), {
          message: `wasmImport: ${base}/z/math_50.wasm is larger than the limit of 114 bytes (options.maxBytes)`,
        });
      });
    });
  }
  /**
   * Run `fn` with `fetch` answering every URL ending in a key of `bodies` with that body, handed
   * over in exactly the given pieces (a real server cannot send an empty piece), and a 404 for
   * any other URL. `host.js` looks `fetch` up when it calls it.
   * `length`: `true` declares the real size, a number declares that (a lying server), absent
   * declares none.
   * @param {Record<string, { type: string, pieces: Uint8Array[], length?: boolean | number }>} bodies
   * @param {() => Promise<void>} fn
   */
  const withPieces = async (bodies, fn) => {
    const real = globalThis.fetch;
    globalThis.fetch = /** @type {any} */ ((/** @type {URL} */ url) => {
      const key = Object.keys(bodies).find((k) => String(url).endsWith(k));
      if (key === undefined) return Promise.resolve(new Response(null, { status: 404 }));
      const { type, pieces, length } = /** @type {{ type: string, pieces: Uint8Array[], length?: boolean | number }} */ (bodies[key]);
      const actual = pieces.reduce((n, p) => n + p.byteLength, 0);
      const size = typeof length === "number" ? length : actual;
      let i = 0;
      const stream = new ReadableStream({
        pull(c) {
          if (i < pieces.length) c.enqueue(pieces[i++]);
          else c.close();
        },
      });
      const headers = { "content-type": type, ...(length ? { "content-length": String(size) } : {}) };
      return Promise.resolve(new Response(stream, { headers }));
    });
    try {
      await fn();
    } finally {
      globalThis.fetch = real;
    }
  };
  const split = (/** @type {Uint8Array} */ b, /** @type {number[]} */ at) => {
    const out = [];
    let from = 0;
    for (const to of [...at, b.byteLength]) {
      out.push(b.slice(from, to));
      from = to;
    }
    return out;
  };
  const empty = new Uint8Array(0);
  /** @type {[string, (b: Uint8Array) => Uint8Array[]][]} */
  const shapes = [
    ["the whole body, then an empty piece", (b) => [b, empty]],
    ["an empty piece, then the whole body", (b) => [empty, b]],
    ["three pieces with empty ones between", (b) => { const [x, y, z] = split(b, [10, 60]); return [/** @type {Uint8Array} */ (x), empty, /** @type {Uint8Array} */ (y), empty, /** @type {Uint8Array} */ (z)]; }],
    ["one byte at a time", (b) => Array.from(b, (v) => Uint8Array.of(v))],
    ["one piece that is a view into a larger buffer", (b) => { const big = new Uint8Array(b.byteLength + 4096); big.set(b, 100); return [big.subarray(100, 100 + b.byteLength)]; }],
  ];
  for (const [name, cut] of shapes) {
    for (const length of [true, false]) {
      it(`every byte arrives, the .wit and the .wasm: ${name}, ${length ? "length declared" : "no length"}`, async () => {
        const wasm = await readFile(fixture("math_50.wasm"));
        const wit = await readFile(fixture("math_50.wit"));
        for (const type of ["application/octet-stream", "application/wasm"]) {
          const bodies = {
            "/s/math_50.wasm": { type, pieces: cut(wasm), length },
            "/s/math_50.wit": { type: "text/plain", pieces: cut(wit), length },
          };
          await withPieces(bodies, async () => {
            const m = /** @type {any} */ (await wasmImport("http://pieces.invalid/s/math_50.wasm", {}, { maxBytes: 115 }));
            assertStrictEquals(m.add(3, 4), 7);
            assertThrows(() => m.add("x", 1), TypeError); // the .wit arrived whole: typed calls
          });
        }
      });
    }
  }
  // The buffer DOUBLES only past 64 KiB with no declared length, and a declared length that is
  // too low or too high takes its own path: a .wit of about 300 KiB, in 1 KiB pieces, covers each.
  /** @type {[string, (n: number) => boolean | number | undefined][]} */
  const declared = [
    ["no length (the buffer doubles from 64 KiB)", () => undefined],
    ["the real length", () => true],
    ["a length too low (100 bytes)", () => 100],
    ["a length too high (by 5000)", (n) => n + 5000],
  ];
  /**
   * A module of about 300 KB whose every byte matters: `data` is its data segment, and its one
   * export `sum()` hashes that memory, byte by byte (acc = acc * 31 + byte, as an i32). A byte
   * lost, moved or changed anywhere in the body changes the answer or fails the compile.
   * @param {Uint8Array} data
   */
  const checksumModule = (data) => {
    const u = (/** @type {number} */ n) => { const out = []; do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); return out; };
    const s = (/** @type {number} */ n) => { const out = []; for (;;) { const b = n & 0x7f; n >>= 7; if ((n === 0 && !(b & 0x40)) || (n === -1 && b & 0x40)) { out.push(b); return out; } out.push(b | 0x80); } };
    const section = (/** @type {number} */ id, /** @type {number[]} */ body) => [id, ...u(body.length), ...body];
    const n = data.byteLength;
    const code = [
      0x01, 0x02, 0x7f, // locals: i, acc (i32)
      0x03, 0x40, // loop
      0x20, 0x01, 0x41, 0x1f, 0x6c, // acc * 31
      0x20, 0x00, 0x2d, 0x00, 0x00, 0x6a, 0x21, 0x01, // + load8_u(i) -> acc
      0x20, 0x00, 0x41, 0x01, 0x6a, 0x22, 0x00, // i = i + 1
      0x41, ...s(n), 0x49, 0x0d, 0x00, // br_if (i < n)
      0x0b, 0x20, 0x01, 0x0b, // end; acc
    ];
    const head = [
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...section(1, [0x01, 0x60, 0x00, 0x01, 0x7f]),
      ...section(3, [0x01, 0x00]),
      ...section(5, [0x01, 0x00, ...u(Math.ceil(n / 65536))]),
      ...section(7, [0x01, 0x03, 0x73, 0x75, 0x6d, 0x00, 0x00]),
      ...section(10, [0x01, ...u(code.length), ...code]),
    ];
    const segment = [0x01, 0x00, 0x41, 0x00, 0x0b, ...u(n)]; // one active segment at 0
    const dataHead = [0x0b, ...u(segment.length + n), ...segment];
    const out = new Uint8Array(head.length + dataHead.length + n);
    out.set(head, 0);
    out.set(dataHead, head.length);
    out.set(data, head.length + dataHead.length);
    return out;
  };
  for (const [name, lengthOf] of declared) {
    it(`a module of about 300 KB in 1 KiB pieces arrives byte for byte: ${name}`, async () => {
      const data = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 7 + 13) & 0xff);
      let want = 0;
      for (const b of data) want = (Math.imul(want, 31) + b) | 0;
      const wasm = checksumModule(data);
      const pieces = Array.from({ length: Math.ceil(wasm.byteLength / 1024) }, (_, i) => wasm.slice(i * 1024, (i + 1) * 1024));
      for (const type of ["application/octet-stream", "application/wasm"]) {
        await withPieces({ "/k/sum.wasm": { type, pieces, length: lengthOf(wasm.byteLength) } }, async () => {
          const m = /** @type {any} */ (await wasmImport("http://pieces.invalid/k/sum.wasm"));
          assertStrictEquals(m.sum(), want);
        });
      }
    });
    it(`a .wit of about 300 KiB in 1 KiB pieces arrives whole: ${name}`, async () => {
      const real = await readFile(fixture("math_50.wit"), "utf8");
      const wit = new TextEncoder().encode(`// ${"x".repeat(300_000)}\n${real}`);
      const pieces = Array.from({ length: Math.ceil(wit.byteLength / 1024) }, (_, i) => wit.slice(i * 1024, (i + 1) * 1024));
      const wasm = await readFile(fixture("math_50.wasm"));
      const bodies = {
        "/d/math_50.wit": { type: "text/plain", pieces, length: lengthOf(wit.byteLength) },
        "/d/math_50.wasm": { type: "application/octet-stream", pieces: [wasm.slice(0, 50), wasm.slice(50)], length: lengthOf(wasm.byteLength) },
      };
      await withPieces(bodies, async () => {
        const m = /** @type {any} */ (await wasmImport("http://pieces.invalid/d/math_50.wasm"));
        assertStrictEquals(m.add(3, 4), 7);
        assertThrows(() => m.add("x", 1), TypeError); // the .wit arrived whole: typed calls
      });
    });
  }
  it("maxBytes must be a positive integer (a count of bytes) or Infinity", async () => {
    for (const maxBytes of [0, -0, -1, 0.5, 114.5, Number.NaN, Number.NEGATIVE_INFINITY, /** @type {any} */ ("100"), /** @type {any} */ (100n)]) {
      await assertRejects(wasmImport(fixture("math_50.wasm"), {}, { maxBytes }), {
        name: "TypeError",
        message: `wasmImport: options.maxBytes must be a positive integer or Infinity, got ${String(maxBytes)}`,
      });
    }
  });
  for (const type of ["application/wasm", "application/octet-stream"]) {
    it(`a body in pieces with a declared length loads whole (${type})`, async () => {
      const body = await readFile(fixture("math_50.wasm"));
      await withServer({ "/p/math_50.wasm": { type, body, pieces: true } }, async (base) => {
        const m = /** @type {any} */ (await wasmImport(`${base}/p/math_50.wasm`, {}, { maxBytes: 115 }));
        assertStrictEquals(m.add(3, 4), 7);
      });
    });
    it(`a connection cut mid-body is an error naming the URL, on either path (${type})`, async () => {
      const body = await readFile(fixture("math_50.wasm"));
      await withServer({ "/c/math_50.wasm": { type, body, cutAt: 60 } }, async (base) => {
        await assertRejects(wasmImport(`${base}/c/math_50.wasm`), (/** @type {Error} */ e) =>
          e.message.startsWith(`wasmImport: could not read the response from ${base}/c/math_50.wasm: `));
      });
    });
  }
  it("createSingleton and InstancePool apply it to each load", async () => {
    await withServer(await wasmRoute("application/wasm", false), async (base) => {
      const refused = (/** @type {Error} */ e) => e.message.endsWith("is larger than the limit of 10 bytes (options.maxBytes)");
      await assertRejects(createSingleton(`${base}/m/math_50.wasm`, {}, { maxBytes: 10 })(), refused);
      await assertRejects(new InstancePool(`${base}/m/math_50.wasm`, {}, 1, { maxBytes: 10 }).acquire(), refused);
    });
  });
});

describe("SPEC 4.0.0 §4 — a WIT import needs a host callback", () => {
  it("no callbacks: refused at load, both named", async () => {
    await assertRejects(wasmImport(fixture("imports_50.wasm")), {
      message: 'wasmImport: no host callback for WIT imports: envMul (WIT "env-mul"), envAdd (WIT "env-add")',
    });
  });
  it("one missing: refused at load, that one named", async () => {
    await assertRejects(wasmImport(fixture("imports_50.wasm"), { envMul: (/** @type {number} */ a, /** @type {number} */ b) => a * b }), {
      message: 'wasmImport: no host callback for WIT import: envAdd (WIT "env-add")',
    });
  });
});

describe("SPEC 4.0.0 §4 — host callback return values are checked", () => {
  // imports_50: scale(x, f) calls env-mul (-> f64); combine(a, b) calls env-add (-> s32).
  const ok = { envMul: (/** @type {number} */ a, /** @type {number} */ b) => a * b, envAdd: (/** @type {number} */ a, /** @type {number} */ b) => a + b };
  /** @type {[string, "scale" | "combine", Record<string, (...a: any[]) => unknown>, string][]} */
  const cases = [
    ["undefined (f64)", "scale", { envMul: () => undefined }, 'host callback envMul (WIT import "env-mul" -> f64) returned undefined (undefined); expected a number'],
    ["null (s32)", "combine", { envAdd: () => null }, 'host callback envAdd (WIT import "env-add" -> s32) returned null (null); expected an integer number in [-2147483648, 2147483647]'],
    ['"12" (f64)', "scale", { envMul: () => "12" }, 'returned "12"; expected a number'],
    ["2.9 (s32)", "combine", { envAdd: () => 2.9 }, "returned 2.9 (number); expected an integer number in [-2147483648, 2147483647]"],
    ["2 ** 31 (s32)", "combine", { envAdd: () => 2 ** 31 }, "returned 2147483648 (number); expected an integer number in [-2147483648, 2147483647]"],
    ["true (s32)", "combine", { envAdd: () => true }, "returned true (boolean); expected an integer number in [-2147483648, 2147483647]"],
    ["17n (s32)", "combine", { envAdd: () => 17n }, "returned 17n; expected an integer number in [-2147483648, 2147483647]"],
    ["a Promise", "scale", { envMul: () => Promise.resolve(12) }, 'host callback envMul (WIT import "env-mul" -> f64) returned a Promise; host callbacks must be synchronous (WASM cannot await)'],
  ];
  for (const [label, call, override, tail] of cases) {
    it(`${label} is refused when the module calls it`, async () => {
      const m = /** @type {Record<string, (...a: number[]) => unknown>} */ (await wasmImport(fixture("imports_50.wasm"), { ...ok, ...override }));
      const args = call === "scale" ? [3.0, 4.0] : [10, 7];
      assertThrows(() => m[call]?.(...args), (/** @type {Error} */ e) => e instanceof TypeError && e.message.endsWith(tail));
    });
  }
  it("correct returns still work: scale(3,4)=12, combine(-2147483648, 0) at the s32 edge", async () => {
    const m = /** @type {Record<string, (...a: number[]) => unknown>} */ (await wasmImport(fixture("imports_50.wasm"), ok));
    assertStrictEquals(m.scale?.(3.0, 4.0), 12.0);
    assertStrictEquals(m.combine?.(-2147483648, 0), -2147483648);
  });
});

describe("http(s) — SPEC 4.0.0 §4: a WIT import returning a string is refused at load", () => {
  it("names the import; the .wasm is never fetched", async () => {
    const wit = "world i { import env-mul: func(p0: f64, p1: f64) -> string; export scale: func(x: f64, factor: f64) -> f64; }";
    const routes = {
      "/sr/imports_50.wasm": { type: "application/wasm", body: await readFile(fixture("imports_50.wasm")) },
      "/sr/imports_50.wit": { type: "text/plain", body: wit },
    };
    await withServer(routes, async (base, hits) => {
      await assertRejects(wasmImport(`${base}/sr/imports_50.wasm`, { envMul: () => "x" }), {
        message: 'wasmImport: a WIT import returning a string is not supported: envMul (WIT "env-mul")',
      });
      assertStrictEquals(hits.get("/sr/imports_50.wasm"), undefined);
    });
  });
});

describe("SPEC 4.0.0 §4 — typed calls check their arguments", () => {
  /** @type {[string, string, unknown[], string][]} */
  const cases = [
    ["math_50.wasm", "add", ["x", 1], 'parameter a (s32) expects an integer number in [-2147483648, 2147483647], got "x"'],
    ["math_50.wasm", "add", [2.7, 1], "parameter a (s32) expects an integer number in [-2147483648, 2147483647], got 2.7 (number)"],
    ["math_50.wasm", "add", [1, 2 ** 31], "parameter b (s32) expects an integer number in [-2147483648, 2147483647], got 2147483648 (number)"],
    ["math_50.wasm", "add", [1], "expects 2 arguments, got 1"],
    ["math_50.wasm", "add", [1, 2, 3], "expects 2 arguments, got 3"],
    ["math_50.wasm", "multiply", [2.5, "4"], 'parameter b (f64) expects a number, got "4"'],
    ["strings_50.wasm", "greet", [42], "parameter name (string) expects a string, got 42 (number)"],
    ["strings_50.wasm", "strLen", [null], "parameter s (string) expects a string, got null (null)"],
    ["booleans_50.wasm", "isEven", ["4"], 'parameter n (s32) expects an integer number in [-2147483648, 2147483647], got "4"'],
  ];
  for (const [file, name, args, tail] of cases) {
    it(`${name}(${args.map((a) => JSON.stringify(a)).join(", ")}) throws a TypeError`, async () => {
      const m = /** @type {Record<string, (...a: unknown[]) => unknown>} */ (await wasmImport(fixture(file)));
      assertThrows(() => m[name]?.(...args), (/** @type {Error} */ e) => e instanceof TypeError && e.message.endsWith(tail));
    });
  }
  it("in-range values still work: add(-2147483648, 0), multiply(NaN, 1) is NaN", async () => {
    const m = /** @type {Record<string, (...a: unknown[]) => unknown>} */ (await wasmImport(fixture("math_50.wasm")));
    assertStrictEquals(m.add?.(-2147483648, 0), -2147483648);
    assertStrictEquals(Number.isNaN(m.multiply?.(Number.NaN, 1)), true);
  });
});

describe("InstancePool — acquire/release", () => {
  it("acquired instance: add(3,3)=6, then run after release: add(7,8)=15", async () => {
    const pool = new InstancePool(fixture("math_50.wasm"), {}, 1);
    const inst = await pool.acquire();
    assertStrictEquals(inst.add(3, 3), 6);
    pool.release(inst);
    assertStrictEquals(await pool.run((m) => m.add(7, 8)), 15);
  });
});

// ── The first review under the final standard (2026-11-30): one test per fix ───────────────────

/** A gitignored folder in the repo, so `deno test` needs write access to that folder only. */
async function withScratch(/** @type {(dir: string) => Promise<void>} */ fn) {
  const scratch = fileURLToPath(new URL("../.test-tmp/", import.meta.url));
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(join(scratch, "uwl-rev-"));
  try {
    await fn(dir);
  } finally {
    await removeScratch(dir);
  }
}
/** The root `math.wasm`: `calculate(a, b)` = a * b + 10, and a `version` global of 1. */
const versioned = (/** @type {string} */ suffix) => `${new URL("../math.wasm", import.meta.url).href}${suffix}`;

describe("SPEC §3 — version pinning (@N)", () => {
  it("@1 on a module whose version is 1 loads: calculate(3, 4) = 22", async () => {
    const m = /** @type {any} */ (await wasmImport(versioned("@1")));
    assertStrictEquals(m.calculate(3, 4), 22);
  });
  it("leading zeros are the same number: @01 loads", async () => {
    const m = /** @type {any} */ (await wasmImport(versioned("@01")));
    assertStrictEquals(m.calculate(1, 1), 11);
  });
  it("@2 is a mismatch naming both versions", async () => {
    await assertRejects(wasmImport(versioned("@2")), (/** @type {Error} */ e) =>
      e.message.includes("version mismatch") && e.message.includes("requested @2") && e.message.includes("module exports version 1"));
  });
  it("a version past 2^53 is compared as written, not rounded", async () => {
    await assertRejects(wasmImport(versioned("@18446744073709551617")), (/** @type {Error} */ e) =>
      e.message.includes("requested @18446744073709551617"));
  });
  it("a pin on a module with no version global is refused", async () => {
    await assertRejects(wasmImport(`${fixture("math_50.wasm").href}@0`), (/** @type {Error} */ e) =>
      e.message.includes('does not export a "version" global'));
  });
  it("no suffix: the version is not checked", async () => {
    const m = /** @type {any} */ (await wasmImport(versioned("")));
    assertStrictEquals(m.calculate(2, 5), 20);
  });
});

describe("wasmPath — what is accepted", () => {
  it("an absolute path string loads (on Windows a drive path is not a URL scheme)", async () => {
    const m = /** @type {any} */ (await wasmImport(fileURLToPath(fixture("math_50.wasm"))));
    assertStrictEquals(m.add(3, 4), 7);
  });
  it("null and a number are refused by name", async () => {
    await assertRejects(wasmImport(/** @type {any} */ (null)), { name: "TypeError", message: "wasmImport: wasmPath must be a string or a URL, got null" });
    await assertRejects(wasmImport(/** @type {any} */ (5)), { name: "TypeError", message: "wasmImport: wasmPath must be a string or a URL, got number" });
  });
  it("an empty path (alone, or before a version) is refused by name: it would name the loader's own file", async () => {
    for (const p of ["", "@1", " ", "\t@2"]) {
      await assertRejects(wasmImport(p), { name: "TypeError", message: "wasmImport: wasmPath is empty: it names no module" });
    }
  });
  it("a path that resolves to the loader's own file by any spelling (?x, #x, its name) is refused by name", async () => {
    for (const p of ["?x", "#x", "?x@1", "universal-wasm-loader.js", "./universal-wasm-loader.js#f", "%75niversal-wasm-loader.js", "./universal%2Dwasm%2Dloader.js"]) {
      await assertRejects(wasmImport(p), (/** @type {Error} */ e) =>
        e.name === "TypeError" && e.message.endsWith("names no module: it resolves to the loader's own file"));
    }
    // The path is shown whole (README "Privacy": a path is never cut) and escaped.
    const long = `#${"h".repeat(300)}\n`;
    await assertRejects(wasmImport(long), { message: `wasmImport: wasmPath ${JSON.stringify(long)} names no module: it resolves to the loader's own file` });
  });
  it("a file: URL whose PATH names a host (an empty host, then //host/) is refused the same way", async () => {
    for (const href of ["file://///127.0.0.1/share/m.wasm", "file:///\\\\127.0.0.1\\share\\m.wasm"]) {
      const url = new URL(href);
      assertStrictEquals(url.hostname, "");
      // Refused before anything is opened; the wording differs where the runtime's URL parser
      // has already dropped the extra slashes (Deno) and so finds no local file name at all.
      const refused = (/** @type {Error} */ e) => / is not read[: (]/.test(e.message) && /^a file: URL (whose path names a host|that names no local file)/.test(e.message.replace(/^.*?: could not read \S+: /, ""));
      await assertRejects(readFileUrl(url), refused);
      await assertRejects(wasmImport(url), refused);
    }
    // A URL the runtime itself cannot turn into a file name: its own error is kept as the cause.
    await assertRejects(readFileUrl(new URL("file:///C:/a%2Fb.wasm")), (/** @type {Error} */ e) =>
      e.message.startsWith("a file: URL that names no local file is not read (") && e.cause instanceof Error &&
      e.message.includes(e.cause.message));
  });
  it("a file: URL naming a host is refused, naming the URL: no network path is opened", async () => {
    await assertRejects(wasmImport(new URL("file://server.invalid/share/m.wasm")), (/** @type {Error} */ e) =>
      e.message.includes("could not read file://server.invalid/share/m.") && e.message.includes("naming a host is not read"));
  });
});

describe("host.js — the two system calls", () => {
  it("readFileUrl: bytes of a file, null for a missing one, undefined for a URL that is not file:", async () => {
    const bytes = await readFileUrl(fixture("math_50.wasm"));
    assertStrictEquals(bytes instanceof Uint8Array && bytes[0] === 0 && bytes[1] === 0x61, true);
    assertStrictEquals(await readFileUrl(fixture("no-such-file.wasm")), null);
    assertStrictEquals(await readFileUrl(new URL("https://example.invalid/m.wasm")), undefined);
  });
  const notAFile = { message: "not a regular file (a folder, a device or a pipe): only files are read" };
  it("readFileUrl: a folder is an error, not a missing file", async () => {
    await assertRejects(readFileUrl(new URL("./", import.meta.url)), notAFile);
  });
  // `/dev/zero` never ends: read, it grew until the read failed (ENOMEM), and `/dev/urandom` read
  // on. Windows has no such file: its device names (CON, NUL) are absent to every runtime there.
  const devices = ["/dev/zero", "/dev/urandom", "/dev/null"];
  const posix = globalThis.process?.platform !== "win32";
  it(`readFileUrl and wasmImport: a device is refused before a byte is read (${posix ? devices.join(", ") : "not on Windows"})`, async () => {
    if (!posix) return;
    for (const d of devices) {
      await assertRejects(readFileUrl(pathToFileURL(d)), notAFile);
      await assertRejects(wasmImport(pathToFileURL(d)), (/** @type {Error} */ e) =>
        e.message === `wasmImport: could not read ${pathToFileURL(d).href}: ${notAFile.message}`);
    }
  });
});

describe("SPEC §2 — a .wit that cannot be read names its URL", () => {
  it("a folder where the .wit should be: the error names the .wit and the reason", async () => {
    await withScratch(async (dir) => {
      await copyFile(fixture("math_50.wasm"), join(dir, "math_50.wasm"));
      await mkdir(join(dir, "math_50.wit"));
      await assertRejects(wasmImport(pathToFileURL(join(dir, "math_50.wasm"))), (/** @type {Error} */ e) =>
        e.message.startsWith("wasmImport: could not read file:") && e.message.includes("math_50.wit: "));
    });
  });
});

describe("SPEC §4 — a host callback is the caller's own property", () => {
  for (const name of ["to-string", "constructor", "value-of", "has-own-property"]) {
    it(`a WIT import named ${name} with no callback is refused at load`, async () => {
      await withScratch(async (dir) => {
        await copyFile(fixture("math_50.wasm"), join(dir, "math_50.wasm"));
        await writeFile(join(dir, "math_50.wit"), `world m { import ${name}: func() -> s32; export add: func(a: s32, b: s32) -> s32; }`);
        await assertRejects(wasmImport(pathToFileURL(join(dir, "math_50.wasm")), {}), (/** @type {Error} */ e) =>
          e.message.includes("no host callback for WIT import") && e.message.includes(`(WIT "${name}")`));
      });
    });
  }
  it("a module importing env.constructor that the .wit does not declare fails to link", async () => {
    // (module (type (func (result i32))) (import "env" "constructor" (func (type 0))))
    const bytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f,
      0x02, 0x13, 0x01, 0x03, 0x65, 0x6e, 0x76, 0x0b, 0x63, 0x6f, 0x6e, 0x73, 0x74, 0x72, 0x75, 0x63, 0x74, 0x6f, 0x72, 0x00, 0x00,
    ]);
    await withScratch(async (dir) => {
      await writeFile(join(dir, "hostile.wasm"), bytes);
      await writeFile(join(dir, "hostile.wit"), "world m { import foo: func() -> s32; }");
      await assertRejects(wasmImport(pathToFileURL(join(dir, "hostile.wasm")), { foo: () => 1 }));
    });
  });
});

describe("SPEC §4 — string types need the module's memory and allocator", () => {
  it("a .wit with a string parameter on a module with no cabi_realloc is refused at load, by name", async () => {
    await withScratch(async (dir) => {
      await copyFile(fixture("math_50.wasm"), join(dir, "math_50.wasm"));
      await writeFile(join(dir, "math_50.wit"), "world m { export add: func(a: string) -> s32; }");
      await assertRejects(wasmImport(pathToFileURL(join(dir, "math_50.wasm"))), (/** @type {Error} */ e) =>
        /declares string (types|parameters) \(add\) but the module exports no "(memory|cabi_realloc)"/.test(e.message));
    });
  });
  it("an exhausted allocator is a named RangeError, not a bare one", async () => {
    const m = /** @type {any} */ (await wasmImport(fixture("strings_50.wasm")));
    assertThrows(() => m.strLen("x".repeat(1 << 20)), (/** @type {Error} */ e) =>
      e instanceof RangeError && e.message.includes("strLen(s: string)") && e.message.includes("cabi_realloc gave no room for parameter s") &&
        e.message.includes("outside the module's"));
  });
  it("a long rejected string is cut in the error message", async () => {
    const { add } = /** @type {any} */ (await wasmImport(fixture("math_50.wasm")));
    assertThrows(() => add("s".repeat(5000), 1), (/** @type {Error} */ e) =>
      e.message.length < 400 && e.message.includes("(a string of 5000 characters)"));
  });
  it("any long rejected value is cut, and one that cannot be shown is still a named TypeError", async () => {
    const { add } = /** @type {any} */ (await wasmImport(fixture("math_50.wasm")));
    const named = (/** @type {Error} */ e) => e instanceof TypeError && e.message.startsWith("wasmImport: add(a: s32, b: s32): parameter a (s32)");
    assertThrows(() => add(Array.from({ length: 5000 }, () => "secret"), 1), (/** @type {Error} */ e) =>
      named(e) && e.message.length < 400 && e.message.includes("characters) (object)"));
    assertThrows(() => add(10n ** 200n, 1), (/** @type {Error} */ e) => named(e) && e.message.length < 400);
    assertThrows(() => add(Object.create(null), 1), (/** @type {Error} */ e) =>
      named(e) && e.message.includes("a value that cannot be shown (object)"));
    assertThrows(() => add({ toString() { throw new Error("no"); } }, 1), (/** @type {Error} */ e) =>
      named(e) && e.message.includes("a value that cannot be shown (object)"));
    assertThrows(() => add(Symbol("s"), 1), (/** @type {Error} */ e) => named(e) && e.message.includes("Symbol(s)"));
  });
  it("a rejected Date is shown in UTC, naming no time zone", async () => {
    const { add } = /** @type {any} */ (await wasmImport(fixture("math_50.wasm")));
    assertThrows(() => add(new Date(Date.UTC(2026, 10, 30, 12)), 1), (/** @type {Error} */ e) =>
      e instanceof TypeError && e.message.endsWith("got 2026-11-30T12:00:00.000Z (object)"));
    assertThrows(() => add(new Date(Number.NaN), 1), (/** @type {Error} */ e) => e.message.endsWith("got Invalid Date (object)"));
  });
});

describe("the WIT parser stays linear", () => {
  // Its own time limit: about 0.5 s idle, but with every core busy Bun's default 5 s per-test
  // limit failed a correct parser 2 to 3 times in 15 to 20 runs, before any assertion ran.
  it("parse time grows with the statements, not their square; a duplicate among them is still refused", { timeout: 30_000 }, () => {
    // Four times the statements take about four times as long when parsing is linear, sixteen
    // times as long when it is quadratic (the old duplicate check: 100,000 statements, 37 s).
    // It fails only when BOTH hold: the time grew like a square AND the large parse took over a
    // second. A ratio alone failed on a fully loaded machine (the small parse is ~10 ms, so one
    // preemption skews it); a second alone is what a quadratic parse of 40,000 far exceeds.
    // Best of three runs each, so one slow moment does not decide it.
    const source = (/** @type {number} */ n) =>
      `world w {\n${Array.from({ length: n }, (_, i) => `  export f-${i}: func(a: s32) -> s32;`).join("\n")}\n}`;
    const best = (/** @type {string} */ src) => {
      let ms = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 3; i++) {
        const started = performance.now();
        parseWit(src);
        ms = Math.min(ms, performance.now() - started);
      }
      return ms;
    };
    const small = source(10_000);
    const large = source(40_000);
    const lines = large.split("\n").slice(1, -1);
    best(small); // warm-up: the first parse also compiles the parser
    const largeMs = best(large);
    const ratio = largeMs / Math.max(best(small), 0.5);
    assertStrictEquals(parseWit(large).exports.length, 40_000);
    assertStrictEquals(ratio < 10 || largeMs < 1000, true, `4x the statements took ${ratio.toFixed(1)}x as long (${largeMs.toFixed(0)} ms)`);
    assertThrows(() => parseWit(`world w {\n${lines.join("\n")}\n  export f-39999: func() -> s32;\n}`), { message: "duplicate export f-39999" });
  });
});

describe("SPEC §11 — every positive time limit is accepted, on every runtime", () => {
  for (const timeoutMs of [2 ** 31, 2 ** 32, 1e12, 1500.5, Number.MAX_VALUE]) {
    it(`timeoutMs: ${timeoutMs} loads over http: add(3,4)=7`, async () => {
      await withServer(await mathRoutes("big"), async (base) => {
        const m = /** @type {any} */ (await wasmImport(`${base}/big/math_50.wasm`, {}, { timeoutMs }));
        assertStrictEquals(m.add(3, 4), 7);
      });
    });
  }
  it("a caller's signal is listened to for the fetch only: every listener is removed again", async () => {
    let listening = 0;
    const signal = /** @type {any} */ ({
      aborted: false,
      reason: undefined,
      throwIfAborted() {
        return undefined;
      },
      addEventListener() {
        listening++;
      },
      removeEventListener() {
        listening--;
      },
    });
    await withServer(await mathRoutes("sig", "world m { export add: func(a: s32, b: s32) -> s32; }"), async (base) => {
      for (let i = 0; i < 3; i++) {
        const m = /** @type {any} */ (await wasmImport(`${base}/sig/math_50.wasm`, {}, { signal }));
        assertStrictEquals(m.add(i, 1), i + 1);
      }
    });
    assertStrictEquals(listening, 0);
  });
});

describe("createSingleton and InstancePool — a failed load is not kept", () => {
  it("createSingleton: fails while the file is missing, loads once it is there", async () => {
    await withScratch(async (dir) => {
      const get = createSingleton(pathToFileURL(join(dir, "math_50.wasm")));
      await assertRejects(get(), (/** @type {Error} */ e) => e.message.includes("file not found"));
      await copyFile(fixture("math_50.wasm"), join(dir, "math_50.wasm"));
      const m = /** @type {any} */ (await get());
      assertStrictEquals(m.add(20, 22), 42);
      assertStrictEquals(await get(), m);
    });
  });
  it("InstancePool: the same, through run()", async () => {
    await withScratch(async (dir) => {
      const pool = new InstancePool(pathToFileURL(join(dir, "math_50.wasm")), {}, 2);
      await assertRejects(pool.run((m) => /** @type {any} */ (m).add(1, 1)), (/** @type {Error} */ e) => e.message.includes("file not found"));
      await copyFile(fixture("math_50.wasm"), join(dir, "math_50.wasm"));
      assertStrictEquals(await pool.run((m) => /** @type {any} */ (m).add(1, 1)), 2);
    });
  });
  it("InstancePool: the size is a positive integer", () => {
    for (const size of [0, -1, 1.5, Number.NaN, /** @type {any} */ ("2")]) {
      assertThrows(() => new InstancePool(fixture("math_50.wasm"), {}, size), { name: "TypeError" });
    }
  });
  it("InstancePool: releasing an instance twice does not hand it to two callers", async () => {
    const pool = new InstancePool(fixture("math_50.wasm"), {}, 1);
    const a = await pool.acquire();
    pool.release(a);
    pool.release(a);
    pool.release(/** @type {any} */ ({}));
    const b = await pool.acquire();
    /** @type {unknown} */
    let second;
    const waiting = pool.acquire().then((c) => {
      second = c;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assertStrictEquals(second, undefined);
    pool.release(b);
    await waiting;
    assertStrictEquals(second, b);
  });
});

describe("the WASI shim checks what the module hands it", () => {
  /** One 64 KiB page and the shim over it. */
  const shim = () => {
    const memory = new WebAssembly.Memory({ initial: 1 });
    return { memory, wasi: /** @type {any} */ (buildWasiShim({ current: memory })) };
  };
  /** Runs `fn` with console.log and console.error captured. */
  const captured = (/** @type {() => void} */ fn) => {
    const [log, error] = [console.log, console.error];
    /** @type {{ out: string[], err: string[] }} */
    const got = { out: [], err: [] };
    console.log = (/** @type {unknown[]} */ ...a) => {
      got.out.push(a.join(" "));
    };
    console.error = (/** @type {unknown[]} */ ...a) => {
      got.err.push(a.join(" "));
    };
    try {
      fn();
    } finally {
      [console.log, console.error] = [log, error];
    }
    return got;
  };
  it("fd_write: a UTF-8 character split across two iovecs is one character", () => {
    const { memory, wasi } = shim();
    const view = new DataView(memory.buffer);
    new Uint8Array(memory.buffer).set([0x68, 0xc3, 0xa9, 0x0a], 100); // "h", "é" as two bytes, "\n"
    view.setUint32(0, 100, true);
    view.setUint32(4, 2, true); // "h" and the first byte of "é"
    view.setUint32(8, 102, true);
    view.setUint32(12, 2, true); // its second byte and the newline
    let errno = -1;
    const got = captured(() => {
      errno = wasi.fd_write(1, 0, 2, 64);
    });
    assertStrictEquals(errno, 0);
    assertDeepEquals(got.out, ["hé"]);
    assertStrictEquals(view.getUint32(64, true), 4);
  });
  it("fd_write: stderr goes to console.error; any other descriptor is EBADF and prints nothing", () => {
    const { memory, wasi } = shim();
    const view = new DataView(memory.buffer);
    new Uint8Array(memory.buffer).set([0x21], 100);
    view.setUint32(0, 100, true);
    view.setUint32(4, 1, true);
    /** @type {number[]} */
    const codes = [];
    const got = captured(() => {
      codes.push(wasi.fd_write(2, 0, 1, 64), wasi.fd_write(0, 0, 1, 64), wasi.fd_write(3, 0, 1, 64));
    });
    assertDeepEquals(codes, [0, 8, 8]);
    assertDeepEquals(got, { out: [], err: ["!"] });
  });
  it("fd_write: an iovec, an iovec table or a result pointer outside the memory is EFAULT", () => {
    const { memory, wasi } = shim();
    const view = new DataView(memory.buffer);
    view.setUint32(0, 65_530, true);
    view.setUint32(4, 100, true); // runs past the 65,536-byte page
    /** @type {number[]} */
    const codes = [];
    const got = captured(() => {
      codes.push(wasi.fd_write(1, 0, 1, 64), wasi.fd_write(1, 65_532, 1, 64), wasi.fd_write(1, -8, 1, 64));
      view.setUint32(0, 100, true);
      view.setUint32(4, 1, true);
      codes.push(wasi.fd_write(1, 0, 1, 65_534), wasi.fd_write(1, 0, 0x7fffffff, 64));
    });
    assertDeepEquals(codes, [21, 21, 21, 21, 21]);
    assertDeepEquals(got, { out: [], err: [] });
  });
  it("fd_write: a write of no bytes succeeds, reports 0 and prints nothing (no blank line)", () => {
    const { memory, wasi } = shim();
    const view = new DataView(memory.buffer);
    view.setUint32(0, 100, true);
    view.setUint32(4, 0, true);
    view.setUint32(64, 99, true);
    /** @type {number[]} */
    const codes = [];
    const got = captured(() => {
      codes.push(wasi.fd_write(1, 0, 1, 64), wasi.fd_write(2, 0, 0, 64));
    });
    assertDeepEquals(codes, [0, 0]);
    assertDeepEquals(got, { out: [], err: [] });
    assertStrictEquals(view.getUint32(64, true), 0);
  });
  it("fd_write: one buffer named twice may total more than the memory; past 16 MiB it is EFAULT", () => {
    const { memory, wasi } = shim();
    const view = new DataView(memory.buffer);
    new Uint8Array(memory.buffer).fill(0x61, 4096); // "a" to the end of the page
    for (let i = 0; i < 274; i++) {
      view.setUint32(i * 8, 4096, true);
      view.setUint32(i * 8 + 4, 61_440, true);
    }
    /** @type {number[]} */
    const codes = [];
    const got = captured(() => {
      codes.push(wasi.fd_write(1, 0, 2, 4000)); // 122,880 bytes from a 65,536-byte memory
      codes.push(wasi.fd_write(1, 0, 274, 4000)); // 16,834,560 bytes: over the bound
    });
    assertDeepEquals(codes, [0, 21]);
    assertStrictEquals(got.out.length, 1);
    assertStrictEquals(got.out[0].length, 122_880);
    assertStrictEquals(view.getUint32(4000, true), 122_880);
  });
  it("random_get: inside the memory it fills and succeeds; outside it is EFAULT", () => {
    const { memory, wasi } = shim();
    assertStrictEquals(wasi.random_get(1000, 64), 0);
    assertStrictEquals(new Uint8Array(memory.buffer, 1000, 64).some((b) => b !== 0), true);
    assertStrictEquals(wasi.random_get(70_000, 16), 21);
    assertStrictEquals(wasi.random_get(65_530, 16), 21);
    assertStrictEquals(wasi.random_get(-16, 16), 21);
  });
  it("the clock, the sizes and seek: a result pointer outside the memory is EFAULT, not a thrown RangeError", () => {
    const { memory, wasi } = shim();
    const view = new DataView(memory.buffer);
    assertStrictEquals(wasi.clock_time_get(0, 0n, 64), 0);
    assertStrictEquals(view.getBigInt64(64, true) > 0n, true);
    assertStrictEquals(wasi.clock_time_get(0, 0n, 65_536 - 8), 0); // the last eight bytes are inside
    assertDeepEquals(
      [wasi.clock_time_get(0, 0n, 65_536 - 7), wasi.clock_time_get(0, 0n, -8), wasi.fd_seek(1, 0n, 0, 70_000), wasi.fd_seek(1, 0n, 0, -1)],
      [21, 21, 21, 21],
    );
    assertDeepEquals([wasi.environ_sizes_get(0, 4), wasi.args_sizes_get(8, 12), wasi.fd_seek(1, 0n, 0, 16)], [0, 0, 0]);
    assertDeepEquals(
      [wasi.environ_sizes_get(65_534, 0), wasi.environ_sizes_get(0, -4), wasi.args_sizes_get(-1, 0), wasi.args_sizes_get(0, 65_533)],
      [21, 21, 21, 21],
    );
  });
});
