# @ornaments/nest-wasm

Strip packing for the set's material sheets. The package holds [sparrow](https://github.com/JeroenGar/sparrow) (MIT, © 2025 Jeroen Gardeyn, KU Leuven) and [jagua-rs](https://github.com/JeroenGar/jagua-rs) (MPL-2.0), compiled to WebAssembly without modifying either, and a small TypeScript wrapper. [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) has the licence text of every crate compiled in; the build writes it into `licenses.txt`.

The crate, its lock file and the build output in `pkg/` are TopoStack's (`../topostack/packages/nest-wasm`), copied byte for byte. That is why the crate and the `.wasm` are still named `topostack_nest_wasm`: renaming them would mean a rebuild, and two engines to keep in step. To upgrade, upgrade TopoStack's and copy it again.

sparrow solves one problem: fit every part into a strip of fixed height and make the strip as short as possible. The planner in `@ornaments/core` (`src/export/sheet-nest/`) calls it repeatedly to fill whole sheets.

## Using it

```ts
import wasmUrl from "@ornaments/nest-wasm/wasm?url";
import { loadNestEngine } from "@ornaments/nest-wasm";

const engine = await loadNestEngine(wasmUrl);
const result = engine.pack({ items: [{ outline, orientationsDeg: [0, 180] }], stripHeight: 194, spacing: 2, timeLimitMs: 2000 });
```

- **Blocking:** `pack` runs synchronously until its time limit, or until `targetWidth` is met. Call it from a worker; the studio's is `apps/generator/src/lib/studio/nest.worker.ts`.
- **Placements:** each one maps its item's input outline as `p' = R(rotationDeg) · p + (x, y)`. The results lie within `[0, stripWidth] × [0, stripHeight]`, and outlines stay at least `spacing` apart. Outlines may touch the strip edge, and may cross it by at most `fitTolerance` (default 0.01).
- **Holes:** jagua-rs 0.8.3 ignores holes in items, so pass outer boundaries only.
- **Threads:** the build is single-threaded, so it needs no cross-origin isolation.
- **Loading:** `loadNestEngine` is given a URL and fetches it inside wasm-bindgen's generated loader. It is the one request the studio makes outside `lib/studio/io.ts`, for a file of its own build.

## Layout

| Path | What |
| --- | --- |
| `src/lib.rs`, `src/job.rs`, `src/solve.rs` | The wasm-bindgen shim: the JSON job format, the deadline terminator and the progress listener |
| `tests/strip_pack.rs` | Native tests: containment, spacing, orientations, time limit, early stop |
| `src/index.ts` | TypeScript wrapper and wire types |
| `pkg/` | **Committed** build output, so app builds and CI need no Rust |
| `about.toml`, `about.hbs`, `deny.toml` | Licence notice generation and the licence allow-list |

## Rebuilding

Not needed unless the crate changes, and it should change in TopoStack first. `npm test -w @ornaments/nest-wasm` runs `node scripts/build.mjs --check`, which fails when `pkg/` was built from other sources than the ones here.

To rebuild you need rustup (the toolchain is pinned in `rust-toolchain.toml`), `cargo install wasm-bindgen-cli --version 0.2.100 --locked` and binaryen's `wasm-opt` (version 133):

```bash
cargo test --release
node scripts/build.mjs
npm run test -w @ornaments/nest-wasm
cargo about generate about.hbs -o THIRD_PARTY_LICENSES.md
cargo deny check licenses sources
```

No workflow here runs the Rust build; TopoStack's `nest-wasm.yml` does, for the same sources.

## Citation

If you publish work that relies on this, please cite:

- Jeroen Gardeyn, Greet Vanden Berghe, Tony Wauters. "An open-source heuristic to reboot 2D nesting research." arXiv:2509.13329, 2025. https://doi.org/10.48550/arXiv.2509.13329
- Jeroen Gardeyn, Greet Vanden Berghe, Tony Wauters. "Decoupling Geometry from Optimization in 2D Irregular Cutting and Packing Problems: an Open-Source Collision Detection Engine." INFORMS Journal on Computing. https://doi.org/10.1287/ijoc.2024.1025
