# <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icon.svg"><img src="assets/icon-light.svg" alt="" height="42" align="top"></picture> SplitScript

SplitScript is a statically typed language for writing autosplitters. It gives
process memory, settings, timer decisions, errors, asynchronous discovery, and
game-specific providers first-class language and standard-library support, then
compiles each script to a sandboxed WebAssembly GC module for the Auto Splitting
Runtime ABI.

The project is usable for early ports and real-game testing, but it is not yet a
stable release. Source compatibility may change, the VS Code extension is
published through the Marketplace's opt-in pre-release channel, and the
generated module still needs a compatible autosplitting host with WebAssembly
GC enabled.

## The language at a glance

A native state declaration attaches to an exact process name and reads all of
its fields into coherent `old` and `current` snapshots. Lifecycle blocks then
return typed timer decisions:

```splitscript
state "game.exe" {
    level: u32 at 0x1234
}

split {
    return current.level != old.level
}
```

Windows process names include `.exe`. The address above is illustrative; a real
script uses verified addresses or pointer paths. Typed emulator and Unity state
providers cover targets that should not be modeled as native pointer paths.

The compiler checks this code, generates the process/timer update loop, and
emits a `.wasm` module. The extension and CLI share the same compiler,
documentation catalog, formatter, diagnostics, and language service.

## Choose your path

The [installation and host-support guide](docs/INSTALLATION.md) compares the
batteries-included VSIX with native `splitc` / `splitls`, including platform
boundaries, artifact budgets, worker memory behavior, output, and failure
recovery.

### Visual Studio Code authors

Install the [SplitScript Marketplace pre-release][marketplace], open a saved
`.split` file, and run **SplitScript: Open Documentation**. The bundled
**Getting started** guide is a self-contained, compiler-checked path through
attachment, settings, state snapshots, builds, diagnostics, and host loading.
The [latest SplitScript VSIX][latest-vsix] remains available as the rolling
build from every verified push to `master`.

Use **SplitScript: Start Debug Watch** while editing and **SplitScript: Build
Release** for the final module. Both write a neighboring `.wasm` file. The
[extension package page](editors/vscode/README.md) documents every command,
requirement, limitation, and recovery step.

### Native CLI users

Download the matching `splitc` / `splitls` archive from the [latest rolling
release][latest-release], or follow the [native installation
instructions](docs/INSTALLATION.md#native-command-line-tools) to build from
source. From a repository checkout with the Rust toolchain installed:

```console
cargo run --bin splitc -- game.split -o game.wasm --profile release
cargo run --bin splitc -- watch game.split -o game.wasm
cargo run --bin splitc -- fmt game.split
cargo run --bin splitc -- docs
```

A `splitc fmt` run applies matching `.editorconfig` formatting properties
before rewriting the file. A failed build leaves the previous successful
output untouched. `splitc docs` renders the same compiler-owned reference used
by the extension; add a symbol or search term to open a focused page. The same
hierarchy is published as a [searchable HTML
reference](https://livesplit.org/SplitScript/) with semantic SplitScript
highlighting and symbol navigation.

### Authors porting ASL

Start with the bundled **Porting ASL to SplitScript** guide or run:

```console
cargo run --bin splitc -- docs "Porting ASL to SplitScript"
```

The [source guide](docs/ASL_PORTING.md) is self-contained and uses focused,
compiler-checked snippets. It covers semantic migration rather than presenting
complete autosplitter files as templates. Diagnostics also recognize common
foreign spellings and link to the corresponding migration concept when a safe
automatic rewrite is not possible.

### Compiler and tooling contributors

The durable contributor references are:

- [Compiler architecture](docs/COMPILER.md) for parsing, checking, semantic
  queries, Wasm IR, code generation, LSP, and extension workers.
- [Language design](docs/LANGUAGE.md) for source semantics.
- [Standard-library design](docs/STANDARD_LIBRARY.md) for providers and public
  value contracts; exact callable signatures come from generated documentation.
- [Generated-module ABI](docs/ABI.md) and [runtime evolution](docs/RUNTIME_EVOLUTION.md)
  for current and proposed host contracts.
- [Runtime conformance](docs/PORT_CONFORMANCE.md) and [measured baselines](docs/BASELINES.md)
  for what repository verification proves.
- [Porting campaign audit](docs/PORTING_CAMPAIGN_AUDIT.md) for durable findings
  from real migration attempts and maintained runtime evidence.
- [Active roadmap](TODO.md) for prioritized remaining work.
- [VS Code development](editors/vscode/DEVELOPMENT.md) for packaging and
  extension-host tests.

Run the complete repository check before committing compiler or tooling work:

```console
cargo xtask check
```

Build distribution executables with:

```console
cargo build --profile max-opt --bin splitc --bin splitls
```

Outputs are in `target/max-opt`. This profile inherits release
and adds full LTO, one code generation unit, aborting panics, and symbol stripping.
It takes longer to build the compiler itself and targets compiler runtime speed
and distribution size. Ordinary `--release` builds retain Cargo's defaults.
Benchmark it with `cargo run --profile max-opt --example compiler_baseline -- 200`.

The repository check covers formatting and Clippy, runs Rust and VS Code tests, compiles and
validates debug/release modules, and executes the maintained host-runtime
fixtures. Generated artifacts remain under ignored build directories.
The verification matrix exercises the `max-opt` native and embedded compilers
used for distribution; Rust unit and integration tests still use the test profile.
It also renders the documentation site in memory and rejects broken pages,
links, or anchors. `cargo xtask docs` writes a local preview to the ignored
`target/generated-docs` directory; CI regenerates and publishes that output.

## Current product boundaries

SplitScript already supports native process attachment, typed memory paths,
transactional state snapshots, settings, timer actions and observers, failure
and optional values, async discovery, closures and iterators, structs and enums,
strings and collections, conditional state shapes, source-defined Unity
schemas, and typed emulator providers. The compiler-owned reference is the
canonical source for exact symbols, signatures, effects, runtime availability,
and examples.

The compiler emits a Core WebAssembly GC module matching the existing Auto
Splitting Runtime host calls. It does not install that module, configure a timer,
or choose a host UI; load the generated `.wasm` through the host's normal local
module workflow. Older host engines that disable WebAssembly GC cannot
instantiate it.

The emitted modules use the following post-MVP features as needed. There is
currently no configurable MVP-only target; a host must enable WebAssembly GC
and its reference-type dependencies.

| Feature | Use in generated scripts |
| --- | --- |
| GC and reference types | Structs, arrays, strings, collections, snapshots and async frames. |
| Typed function references | Closures and callbacks via `call_ref`. |
| Bulk-memory data segments | Passive literal data used to construct GC byte arrays. |
| Sign-extension instructions | Narrow signed integer conversions. |
| Non-trapping float-to-integer conversions | Saturating numeric casts. |
| Fixed-width 128-bit SIMD | Process signature scans filter 16 candidate starts at once, then verify complete matches. Only scripts retaining the scanner emit these instructions. |

The compiler does not currently emit relaxed SIMD, atomics/threads, memory64,
multiple memories, tail calls, Wasm exception handling or stack switching.
Script errors use ordinary result values, and async suspension uses explicit
frames. Multi-value returns are not currently used for language values. The
module's linear memory uses 32-bit addresses even when reading a 64-bit game's
process addresses. Array-based `Signature.findIn` currently uses scalar reads
from GC storage; the SIMD scanner operates on the existing linear read buffer.

The repository also contains ports and deterministic runtime fixtures used as
implementation evidence. They are not the user guide, are not compatibility
promises, and should not be treated as templates for new scripts.

## License

SplitScript is licensed under either the [Apache License, Version 2.0](LICENSE-APACHE)
or the [MIT License](LICENSE-MIT), at your option.

Unless explicitly stated otherwise, contributions intentionally submitted for
inclusion in SplitScript are dual licensed under the same terms.

[latest-vsix]: https://github.com/LiveSplit/SplitScript/releases/download/latest/splitscript-latest.vsix
[latest-release]: https://github.com/LiveSplit/SplitScript/releases/tag/latest
[marketplace]: https://marketplace.visualstudio.com/items?itemName=LiveSplit.splitscript
