# blood-3d-formats (pinned copy)

Copied from [needle-tools/blood-3d-formats](https://github.com/needle-tools/blood-3d-formats) at version 0.3.1, commit
`dc498c144ca6fd1dd58cad5f55a08ca2bd45f356` (MIT, see [LICENSE](LICENSE)) for PRD-029,
and the `draco` package of the same commit (Apache 2.0, see [draco/LICENSE](draco/LICENSE)) for PRD-030.

Copied: the `ktx2`, `zstd` and `deflate` packages, without their `cabi/` subpackages, without
their `parallel` files, `ktx2/write.blood`, `zstd/encode.blood` and their tests (the writers and the parallel
files need `std.tasks.Tasks`, which a `caps: []` package has no right to, and the tests are not used here).
No entry of the upstream `NOTICE.md` names these packages: they are written from the KTX 2.0
specification, the Khronos Data Format Specification 1.4 and RFC 8878/1950/1951, so no part of it applies.

Copied: `draco/draco.blood`, `draco/package.blood` and `draco/LICENSE`, without the encoder
(`draco/encode.blood`), its `cabi/` and `parallel/` subpackages and its tests. The upstream
`NOTICE.md` names Draco: Copyright The Draco Authors, the decoder rewritten in Blood and changed by
Needle Tools GmbH, Apache License 2.0.

Changes to copied files (nothing else was edited):

- `ktx2/package.blood`: `caps: []` added, `test_caps` removed, and `caps: []` added to both deps.
- `zstd/package.blood`: `caps: []` added and `test_caps` removed.
- `draco/draco.blood`, three changes of ours:
  1. `DecodedAttribute.normalized` keeps the normalized byte of an attribute, so the caller can scale it (PRD-030).
  2. `read_metadata` refuses a metadata value without bytes, as Google's decoder in r188 does.
  3. `put_varint` is copied from `draco/encode.blood`, because `with_metadata` needs it.

The earlier patches for metadata, damaged files and the fixed Huffman tables are gone: version 0.3.1 has its own.

Upstream asks for Blood 0.0.30. These four packages also build and pass our tests with the pinned Blood 0.0.23. The
`avif`, `exr`, `hdr` and `gltf-compress` packages were changed for 0.0.30, so check them before you copy them.
