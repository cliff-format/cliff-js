# Changelog

All notable changes to the CLIFF JavaScript packages are recorded here. Each version lists the
features that changed behaviour, the packaging and documentation work around them, and the notes
that matter to people building against the library.

## 0.3.0 — 2026-12-25

- Support CLIFF 1.2 documents with explicit message formats, recursive group
  defaults, replacement and clearing, and whole-document duplicate diagnostics.
- Default new documents to 1.2 and validate edits using the file's declared version.
- Preserve empty targets and check the width of rendered samples.

## 0.2.1 — 2026-12-12

### Changed

- The strict version line accepts exactly one space between `CLIFF` and the version, matching the
  ABNF and the other implementations; tolerant mode still repairs other spacing.
- An entry marker with surrounding whitespace inside the angle brackets is rejected in strict mode
  and normalized with a `name-normalized` correction in tolerant mode.
- Core validation checks the structural form of ICU MF1/MF2 messages, not only brace balance.
- `checkWidth` evaluates the longest plural/select/MF2 variant instead of skipping ICU targets.
- Conformance documentation now records the behavior shared with `cliff-python` and `cliff-dotnet`.

## 0.2.0 — 2026-11-02

### New Features

- Added `@cliff-format/i18n`, a CLIFF-native web runtime with a scoped `t()` builder, canonical entry ID
  resolution, locale fallback, a compile-time source/type state machine, diagnostics and React
  bindings.
- Added full ICU support: MessageFormat 2 through `messageformat`, and MessageFormat 1 through
  `@messageformat/icu-messageformat-1`, with `format()`, `formatToParts()`, markup parts and an
  opt-out `@cliff-format/i18n/lite` entry.
- Added `@cliff-format/translate`, a server/build-side DeepSeek client that sends and receives
  CLIFF only. Defaults are `deepseek-flash`, temperature 1.3 and disabled thinking; responses are
  parsed tolerantly and merged by canonical entry ID.
- Added `@cliff-format/vite`, which imports `.cliff` files as raw CLIFF modules, generates
  `virtual:cliff` resources and an ambient `CliffCanonicalId` union, and refreshes both on HMR.
- Added status queries and enum-like vocabulary exports: `query()`, `untranslated()`,
  `byStatus()`, `statusCounts()`, `STATUS`, `VARIANT`, vocabulary guards and
  `canTransitionStatus()`. Writes now reconcile `initial`/`translated`/review invalidation
  without requiring manual status bookkeeping.
- Added `docs/web-localization.md` and package READMEs for the new packages.

### Other Changes

- Released the web packages together. `@cliff-format/core` and `@cliff-format/json` keep
  their 0.1.0 behavior; all packages share the 0.2.0 version.
- Renamed runtime key-facing APIs to entry IDs: the generated union is `CliffCanonicalId`, input is
  `EntryIdInput`, resolution returns `ResolvedEntryId`, error classes use `*EntryError`, and
  collection methods are `entryIds()`. The `missing` option value `"key"` is now `"entryId"`.
- Added package-boundary, version, browser-bundle, publint and Are the Types Wrong checks for the
  new packages.
- Updated the root README, architecture, API, browser and conformance documentation.

---

## 0.1.0 — 2026-10-22

First public release.

### New Features

- Added `@cliff-format/core`, a browser-first CLIFF 1.0/1.1 data model, strict parser, tolerant
  parser and canonical serializer.
- Added strict parsing that rejects exactly what the grammar rejects: identifiers are
  case-sensitive and never rewritten, tags stay in their closed vocabularies, terminators are
  accepted but never re-emitted, layout stays a warning, and resource limits are enforced.
- Added tolerant parsing with the seven relaxations of specification Appendix C, and a per-repair
  report covering list shape, repeated fields, quoted tags, quoted IDs, quoted keys, identifier
  normalization, collisions and version spelling. The mode enforces the C.6 output guarantee.
- Added a canonical serializer that preserves the version line the document declared and is a
  fixed point under parse/serialize.
- Added validation for required fields, closed vocabularies, status rules, duplicate IDs, ICU
  brace balance, file layout, display width and style.
- Added `@cliff-format/json` with lossless CLIFF-shaped JSON, plus flat and nested JSON for
  runtime resources. Imports report key normalization and collision repairs; flat and nested
  exports are documented as lossy.
- Added opt-in validation checks: `checkLayout` promotes a layout mismatch to an error,
  `style` reports style-guide deviations, and `checkWidth` reports display-width overflow.
- Added configurable resource limits for bytes, lines, line length, decoded strings, group path
  segments, list items and entry count, so an oversized document fails with a located error
  instead of exhausting memory.

### Other Changes

- Added a TypeScript API with ESM and CommonJS builds, conditional exports and strict declaration
  files.
- Added the English version control policy, commit and version checks, and CI workflows for
  Node 22/24/26 and Chromium/Firefox/WebKit.
- Adopted a `main`/`dev` branch workflow: feature and fix work targets `dev`; releases merge
  `dev` into `main` and are tagged on `main`.
- Vendored the CLIFF specification examples and `cliff-test` conformance fixtures with source
  metadata.
- Added package metadata checks with publint and Are the Types Wrong, plus an isolated tarball
  install smoke test.
- Restyled the README around the CLIFF wordmark, the package map and the browser-first API.
- Kept 0.1.0 focused on the core parser, serializer, validator and JSON converter. No CLI, Node
  file loader, benchmark, runtime i18n or additional format converter is included.

### For developers

- Node.js 22 or newer is required for tooling. The runtime packages have no dependencies;
  `@cliff-format/json` declares `@cliff-format/core` as a peer dependency.
- Build with `pnpm build` and validate package metadata with `pnpm check:package`.
- Run the test suite with `pnpm test` and the browser suite with `pnpm test:browser`.
- Run the full local gate with `pnpm verify`. No benchmark is included.
