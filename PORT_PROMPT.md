# universalWasmLoader — New Language Port Prompt

Use this document as the starting prompt when implementing a new language port of the universalWasmLoader spec. It captures the design ideal, the proven architecture, and the hard-won lessons from the Rust port.

> **Read this first (corrected 2026-11-30).** [`SPEC.md`](SPEC.md) is the contract, at version
> 4.1.0; where this prompt and SPEC.md differ, SPEC.md is right. Three things this prompt used to
> say are no longer true and have been corrected below:
>
> - **There is one ABI profile, the Canonical ABI** (SPEC § 4, § 5). The "Wasic ABI" (`__malloc`,
>   `__str_ret_ptr`) was removed in SPEC 3.0.0, and with it any auto-detection between profiles.
> - **In the JS/TS reference a load is asynchronous**: `await wasmImport(...)`. The patterns below
>   show the SHAPE a port should offer its users in its own language, not this package's syntax;
>   the reference has no `m.call(...)` and no generic parameter.
> - **The reference suite is SPEC § 8 in full, its "Refusals (4.0.0)" table included**, not a count
>   of assertions: SPEC 4.0.0 turned silent results into errors, and a port must show each one.

---

## The Goal: Match the TypeScript Import Model

The TypeScript reference is the UX ideal. Every language port should approximate it as closely as the target language allows. The user should feel like they are importing a module the same way they import any other dependency — plain path string, no boilerplate, no async ceremony, no manual error unwrapping.

**The patterns a port should offer (shown as pseudo-TypeScript; in the JS reference each load is
`await wasmImport(...)`, and there is no `call` method or generic parameter):**

```typescript
// Pattern 1 — universal handle, dynamic call
const m = wasmImport("./math.wasm");
const result = m.call("add", [3, 4]);       // 7

// Pattern 2 — destructuring (bind individual exports)
const { add, square } = wasmImport("./math.wasm");
const result = add(3, 4);                   // 7

// Pattern 3 — typed interface (named methods, type-checked)
interface MathModule {
  add(a: number, b: number): number;
  square(x: number): number;
}
const math = wasmImport<MathModule>("./math.wasm");
const result = math.add(3, 4);             // 7
```

In a language that can load a local file synchronously, the user never writes:
- `await` for loading a local file
- `.unwrap()` / `try!` / manual error handling at each call site
- A wrapper function to register host callbacks
- An ABI profile selection
- A path helper to locate the fixture

---

## Spec and Reference Implementations

| Resource | Location |
| --- | --- |
| Spec | `../universalWasmLoader-js/SPEC.md` |
| JS/TS reference impl | `../universalWasmLoader-js/` — read `abi.js`, `wit-parser.js`, `universal-wasm-loader.js` |
| Rust port (complete) | `../universalWasmLoader-rs/` — `src/lib.rs`, `src/abi.rs`, `src/wit_parser.rs` |
| Test fixtures | `../universalWasmLoader-js/tests/` — copy `.wasm` + `.wit` pairs, do not hand-edit binaries |

Before writing any ABI logic, read `abi.js`. The port must match the JS reference exactly.

---

## Required Public API

Implement all of the following. Map each to the most idiomatic equivalent in the target language.

### 1. `wasm_load(path, callbacks?) → Handle`

**Synchronous.** Loads from a file path only. This is the primary entry point — no `await`, no async runtime in user space. Auto-detects `.wit` (replace `.wasm` → `.wit`). Falls back to raw WASM exports if no `.wit` is found.

```
// User writes:
m = wasm_load("math.wasm")
result = m.call("add", [3, 4])
```

### 2. `wasm_import(source, callbacks?) → Handle` *(async)*

**Asynchronous.** Accepts both file paths and `http://`/`https://` URLs. Does IO first (file or HTTP), then runs compilation in a background/blocking context so it does not block the async runtime. Required for URL sources; optional for file paths.

```
// User writes (only when they need URLs or are already in async):
m = await wasm_import("https://example.com/math.wasm")
```

### 3. Bind / Destructure

Extract a named export as a standalone callable. Approximates JavaScript destructuring.

```
// User writes:
m = wasm_load("math.wasm")
add = m.bind("add")       // returns a callable
result = add(3, 4)
```

In languages with destructuring syntax, support it natively if possible.

### 4. Typed Interface / Struct

A language-idiomatic way to declare a named handle with typed methods. In Rust this is a `macro_rules!` macro; in Python a class decorator; in Go a code-generated struct; in C# a source generator or generic wrapper. The `load` constructor must be **synchronous**.

```
// The target ergonomics (Rust syntax shown):
wasm_interface! {
    pub struct Math {
        fn add(a: i32, b: i32) -> i32;
        fn square(x: i32) -> i32;
    }
}
math = Math.load("math.wasm")
result = math.add(3, 4)
```

### 5. `create_singleton(path, callbacks?) → Loader`

Returns a callable that loads once on first call and returns the same handle on every subsequent call. All callers share the same instance (reference-counted or equivalent). Provides an identity-check method (`ptr_eq` in Rust, `is` in Python, etc.).

### 6. `InstancePool(path, callbacks?, size)` *(async)*

Pre-instantiates N independent WASM instances — each with its own linear memory. Provides a `run(fn)` method that atomically acquires an instance, calls `fn`, and releases it — even if `fn` throws/returns an error. Uses the language's semaphore/channel primitive to block callers when all instances are busy.

### 7. `Callbacks` Builder

Lets users register host import functions. The key is the **camelCase** WIT import name (e.g. `"envMul"` for `env-mul`). Closures/lambdas receive decoded native values — no manual encoding. Types are inferred from the closure signature where possible.

```
cbs = Callbacks()
    .on("envMul", lambda a, b: a * b)
    .on("envAdd", lambda a, b: a + b)
m = wasm_load("imports.wasm", cbs)
```

---

## Critical Invariants

### WIT Name Conventions

Every WIT function has **three** name forms. Getting this wrong produces "export not found" errors with no obvious cause.

| Field | Form | Example | Used for |
| --- | --- | --- | --- |
| Source name | kebab-case | `is-positive` | WIT file identity |
| Binary name | camelCase | `isPositive` | Actual WASM export name — use this when calling `wasmtime`/runtime |
| API name | snake_case (or lang-idiomatic) | `is_positive` | User-facing method/key name |

**Never look up a WASM export by its snake_case or kebab-case name.** Always look up by camelCase (`camel_name`). Import names use underscores instead of camelCase (`env-mul` → `env_mul`).

### ABI: one profile, the Canonical ABI

There is no profile to select and none to detect (SPEC § 4, § 5; the older "Wasic" profile is gone).
A module whose `.wit` uses `string` must export `memory` and `cabi_realloc`; fail the load, by
name, when it does not.

### ABI: Export Call Paths

`SPEC.md` § 4 and § 5 are authoritative; `abi.js` is the reference implementation. Summary:

| String param encoding | String return decoding |
| --- | --- |
| `cabi_realloc(0,0,1,len)` → write bytes → pass `(ptr, len)` | call fn → it returns an i32 ptr to a callee-allocated `[ptr, len]` pair; read the little-endian pair, decode, then call `cabi_post_<name>(retPtr)` |

Bool encoding: `true → 1`, `false → 0` on input; `!= 0 → true` on return. Numerics pass through
as-is. Every argument is checked against its WIT type and nothing is coerced (SPEC § 4, "Typed-call
arguments"). A pointer and a length that come from the module are checked against its memory
before they are used.

### ABI: Import Side (Host Callbacks)

Register callbacks in the WASM linker under the `"env"` namespace before instantiation. Memory (`env.memory`) is only available after instantiation, so **read memory from the caller context at call time**, not during registration. This avoids the chicken-and-egg problem.

### Version Pinning

Support `@N` suffix on path strings: `"my_module.wasm@2"` asserts the module's `version` i32 global equals `2`. Error if mismatched.

---

## What Belongs in the Module, Not in User Space

This is the key lesson from the Rust port. The following must be handled **inside the library**, never delegated to the caller:

| Concern | Wrong (user space) | Right (module internal) |
| --- | --- | --- |
| Async loading | `m = await load(path)` for local files | `m = load(path)` — sync by default |
| Error unwrapping | `result = m.call(...).unwrap()` | Use `?` / exceptions / idiomatic propagation |
| Path helpers | `fixture("tests/math.wasm")` | `wasm_load("tests/math.wasm")` — plain strings |
| Callback wrappers | `.on("envMul", host_fn(lambda...))` | `.on("envMul", lambda a, b: a * b)` |
| ABI selection | `wasm_load(path, abi="wasic")` | Auto-detected from binary |
| WIT path | `wasm_load(path, wit="math.wit")` | Auto-detected: `.wasm` → `.wit` |

---

## Test Suite

The test suite must pass every row of [SPEC.md §8](../universalWasmLoader-js/SPEC.md), the
**Refusals (4.0.0)** table included. Fixture files live in `tests/`: copy them unmodified from
`../universalWasmLoader-js/tests/` together with `tests/fixtures.json`, and verify every sha256
in it.

| Fixture | WASM exports | What it covers |
| --- | --- | --- |
| `math_50` | `add`, `multiply`, `square` | numeric passthrough |
| `booleans_50` | `isPositive`, `inRange`, `isEven` | bool normalization |
| `strings_50` | `greet`, `shout`, `strLen` | string params + returns |
| `imports_50` | `scale`, `combine` | host import callbacks |
| `wasi_io_50`, `init_check` | `logAndDouble`; `getValue` | the WASI shim; `_initialize` (SPEC § 10) |
| lifecycle | singleton, pool | identity + concurrent pool |
| refusals | — | every row of SPEC § 8 "Refusals": each must fail, naming what the table names |

After implementing the base spec suite, add tests for the three user-facing patterns:

| Pattern | Tests |
| --- | --- |
| `wasm_load` + `call` | All spec fixtures without async |
| `bind` | Bind one export; bind multiple exports from the same handle |
| Typed interface | One interface per fixture covering all exports |

All tests should use the language's idiomatic error propagation — no manual unwrapping or try/catch at each assertion.

---

## Implementation Order

1. **WIT parser** — regex-based, no external dependencies. Parse `name`, `camel_name`, `snake_name` from `.wit` source. Verify against the JS reference.
2. **ABI layer** — implement `call_wasic_export`, `call_component_export`, `call_raw_export`, and `link_import_env`. Verify each with the corresponding fixture before moving on.
3. **Core handle** — the `ModuleExports`/equivalent type that wraps runtime state and exposes `call` / `call_dyn`.
4. **`wasm_load`** — synchronous file loader. Run the spec test suite against it before adding any async code.
5. **`wasm_import`** — async file + URL loader. Reuse the same instantiation path; only the IO layer differs.
6. **`bind`** — thin wrapper over `call`; one or two lines.
7. **Typed interface** — macro, decorator, or codegen pattern; calls `wasm_load` internally.
8. **`create_singleton`** — one-time init with language's lazy/once primitive.
9. **`InstancePool`** — async; semaphore-guarded pool of handles.

---

## Development Notes

- **Do not expose the WASM runtime type system** — users work with native language types only (`int`, `float`, `str`, `bool`). The port translates to/from WASM values internally.
- **Callbacks must clone/capture** — the host callback must own everything it needs; it will be called from inside the WASM runtime after the setup scope has ended.
- **Blocking work in async runtimes** — compilation (`Module::new` equivalent) is CPU-intensive. Offload it to a thread pool when called from an async context. Never call blocking HTTP inside a blocking-thread context — do the HTTP fetch in the async context first, then hand off bytes.
- **`once_cell` / lazy equivalent for singleton** — use the language's standard lazy-initialization primitive. In Rust, `std::sync::OnceLock::get_or_try_init` requires nightly; use `once_cell::sync::OnceCell` instead.
- **Do not use `snake_name` to look up WASM exports** — always use `camel_name`. This is the single most common source of "export not found" errors.
- **Pin the WASM runtime version** — ABI behavior changes between major versions. Document the pinned version in the project manifest.
