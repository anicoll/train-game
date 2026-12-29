# Vegetation & Terrain — Research for Near-Photographic Rebuild

Scope: Three.js r180, GitHub Pages, school Chromebooks (Intel Celeron/UHD, 720p–768p,
pixelRatio ≤1.5). Current state to replace: 920 instanced icosahedron canopies
(`flatShading`, HSL lime) + 170 cones in [scenery.ts](/home/anicoll/dev/train-game/src/scenery.ts:91),
1750 m terrain at 150 segments with per-vertex patchwork tints × an 80×-repeated
canvas texture in [world.ts](/home/anicoll/dev/train-game/src/world.ts:133) and
[textures.ts](/home/anicoll/dev/train-game/src/textures.ts:29).

**Budgets:** <250 total draw calls (project cap), ~300–500k submitted
triangles/frame, vegetation ≤20 calls. Desktop 60 Hz results at 60k tufts /
5,000 trees ([forest budget](https://digitalgarden.si/blog/threejs-forest-performance-budget/))
prove the techniques; scale counts down ~3–4× for Chromebooks.

## 1. Trees: hybrid by distance-to-track, not per-frame LOD

Key adaptation: the camera rides the track, so a tree's distance **to the
track** bounds its closest viewing distance. Assign detail statically by that
distance — no `THREE.LOD` swapping, no popping on approach. Distance-LOD/impostors
cut submitted triangles ~5× and ~10× respectively in a 1,600-tree fixture
(1,032,193 → 193,921 → 96,247 tris), at +1–2 bucket draw calls
([1600 trees measured](https://dev.to/alicia_lu/1600-trees-in-threejs-mesh-lod-and-816-view-impostors-measured-3k75)).

Three canopy options, honestly compared:

- **Multi-blob merged + leaf-noise texture (keep, fix).** 3–5 displaced
  blobs/tree, fine leaf speckle, desaturated, no flat shading. Cheap
  (60–400 tris), solid from every angle, but reads as "broccoli" alone
  ([FoliMesh](https://folimesh.com/blog/threejs-forest-performance)).
- **Crossed alpha cards (near/mid workhorse).** 2–3 crossed quads per blob,
  6–9/tree, 12–18 tris/tree, one leaf-cluster texture
  ([Digital Garden](https://digitalgarden.si/blog/threejs-forest-performance-budget/);
  [Shengyu](https://shengyugames.com/devlog/three-js-forest-scene), `alphaTest: 0.45`).
  Best silhouette-per-triangle; see-through holes cured by the blob core below.
- **Billboard impostors (far only).** One yaw-only quad, 2 tris, 8-view azimuth
  atlas (128² cells; 16-view bought nothing). Fits the eye-level cab camera.
  Bake trunk + shaded side into the atlas or far trees look emissive-flat.

**Recommended hybrid:** blob core *inside* card shell. Core (3 dark,
desaturated displaced blobs) fills card gaps and gives volume; shell cards sit
slightly larger. Near ≈150–250 tris/tree; mid: 1 cross/blob, detail-0 core (~80).

**Texture & material rules for cards** ([transparency guide](https://www.3d-asset.com/guides/threejs-transparency-sorting-renderorder-depthwrite/)):

- `alphaTest: 0.35–0.5`, `transparent: false`, `depthWrite: true`,
  `side: DoubleSide`. Opaque-queue cutout needs **no per-instance sorting** —
  blended foliage does, and three.js sorts per-object, not per-triangle, so
  crossing blended cards can never sort correctly. Never blend leaves.
- Texture: leaf-cluster photo/dense canvas, 256² near / 128² mid, opaque
  interior, alpha holes only at edges, padded, sRGB. Shapes must be *thick*
  in alpha — thin needles average below cutoff in mipmaps and crowns go bald
  ([mip collapse](https://vidar.games/posts/tree-alpha-coverage/)). Pre-scale
  alpha per mip (Castaño fix) or bias alpha up so mip-3 still passes 0.5.
- Shadows: set `customDepthMaterial = MeshDepthMaterial({map, alphaTest})`
  or shadows are rectangles. Cheaper: near trees cast, mid/far don't.
- Tint: `setColorAt` desaturated (h≈0.24–0.30, s≈0.35–0.5, l≈0.16–0.28) over
  a mid-green texture — current pale tint over *white* is the lime cause.

**Wind:** patch `MeshStandardMaterial` via `onBeforeCompile`, displace by
height² (roots planted), phase from `instanceMatrix[3].xz`, one shared `uTime`
uniform, `customProgramCacheKey` set
([Shengyu](https://shengyugames.com/devlog/three-js-forest-scene)).
Per-vertex cost is trivial; the real cost is card overdraw (discarded texels
still shade), hence the card cap. Skip wind on far impostors.

**Conifers:** jittered, tiered (2–3 stacked) cones, dark noise texture,
6–8 segments — textured tiers read fine at mid/far; flat cones don't.

## 2. Grass: instanced crossed cards in a track strip only

One `InstancedMesh` of crossed-card tufts (2 quads, 4 tris). Never grass over
the whole map — density is a *placement* falloff
([grass guide](https://threejsresources.com/guides/grass)):

- Strip 3–30 m from centreline (outside 2.7 m ballast), jittered grid
  ~1 tuft/2–4 m² inside noise patches, thinning to zero by 30 m. Patchiness
  reads as meadow; uniform fill reads as carpet.
- ~12–18k tufts along the 2.4 km loop (~50–70k tris), randomly ordered in the
  buffer so `mesh.count` can halve adaptively on weak Chromebooks.
- Same wind patch as trees, stronger, top-weighted by UV.y, two octaves,
  distance-faded. Roots tinted toward terrain grass colour; `alphaTest 0.35`;
  receive shadows only. Ballast stays bare except sparse weeds at 2.8–3.5 m.

## 3. Terrain: slope/height shader + world-space detail, no painted splat

A 1024² splat over 1750 m is 1.7 m/texel — too coarse beside the track.
Prefer a procedural blend patching `MeshStandardMaterial`
([terrain shader](https://www.shanebrumback.com/articles/threejs-terrain-lod.html),
[triplanar splat](https://gamecrew.ai/techniques/three/triplanar-terrain-splat-and-atmosphere)):

- **Layers (3, not 5):** grass, dirt shoulder, rock. Fragment rules:
  `rock=smoothstep(0.65,0.8,1−n.y)`, dirt near track/in hollows by noise.
  Four layers ×(diffuse+normal)=8 fetches already; a fifth wasn't worth it
  on integrated GPUs ([Cinevva](https://cinevva-site.pages.dev/blog/2026-02-25-open-world-browser-part-05-budgeting-the-pretty)).
- **Sampling:** world XZ, tile 2–4 m, distance-faded to flat tint (kills
  shimmer). Break tiling with 30–80 m multiply noise; keep vertex colours
  *only* as that large-scale field — 11.7 m patchwork is the current tell.
- **Triplanar:** only where XZ stretches texture (tunnel hill). Full
  triplanar ≈18 fetches is too much here; triplanar-sample rock only, or
  accept stretch under trees/fog. Planar XZ suits ~95% of this terrain.
- **Detail UVs:** skip UV2 plumbing — compute detail UV in-shader from
  `vWorldPos.xz*uDetailScale` in `onBeforeCompile`. Independent of base repeat.

## 4. Scatter rules & clearance envelopes

One rejection sampler for all scatter
([threejs-scatter](https://askalice.github.io/threejs-worldgen/scatter/)):
sample `approxGround`, reject slope (`normal.y<0.85` trees/bushes; rocks align
to normal), reject by density noise, enforce spacing (trees 6–10 m, bushes
3 m), sink 0.15–0.3 m. Cluster — copses, field edges, outcrops.

**Clearance from track centreline** (structure gauge ≈5 m wide × 7 m high must
stay free of fixed obstacles including vegetation
([Trackopedia](https://www.trackopedia.com/en/encyclopedia/railway-system/structure-gauge),
[Tata standard](https://products.tatasteelnederland.com/sites/producttsn/files/S3518001-Civil%20engineering%20requirements%20railways.pdf))):

| Ring | Allowed | Rule |
|---|---|---|
| <3.5 m | nothing above ballast | absolute no-go (gauge + margin) |
| 3–4.5 m | grass tufts only (<0.6 m) | outside 2.7 m ballast edge |
| ≥5 m | low bushes, buried rocks (<1 m) | — |
| ≥4.5–6 m | fence line (continuous, where fenced) | posts+rails, not random |
| ≥7–8 m | trees | trunk ≥ canopy radius + 3.5 m, incl. sway |

Current code rejects trees <15 m — safe but wasteful: it empties the exact
foreground a driver watches. The table above reclaims 7–15 m for trees.
Additionally exclude: road corridors (existing `onRoad`), station platforms,
level-crossing sight triangles (±20 m along road × track sightline), tunnel
hill structures, and water/pond areas if added.

## Concrete recipe (build this)

**Assets to create (all canvas/procedural, no downloads needed):**
1. Leaf-cluster RGBA 256² (×2 tints via instance colour) + 128² mid version —
   thick alpha shapes, padded, mip-alpha scaled.
2. Grass tuft RGBA 128². 3. Terrain: grass-detail, dirt, rock diffuse 512²
   tileable (+normal maps optional; bump via detail noise is cheaper).
4. Grey-rock noise texture for blobs/rocks. 5. Far-impostor atlas: render the
   near tree from 8 azimuths into 8×128² cells at build time (canvas copy),
   or photograph-style painted silhouettes.

**Geometry/counts (static buckets by distance-to-track):**

| Bucket | Count | Tris each | Submitted |
|---|---|---|---|
| Near deciduous (7–45 m): trunk + 3-blob core (detail1) + 9 crossed cards | ~180 | ~220 | ~40k |
| Mid deciduous (45–120 m): trunk + 3-blob core (detail0) + 3 cards | ~450 | ~90 | ~40k |
| Far impostors (>120 m): 8-view quad | ~500 | 2 | ~1k |
| Conifers (tiered cones, all ranges) | ~200 | 30–80 | ~12k |
| Bushes (blob+cards, ≥5 m) | ~600 | ~40 | ~24k |
| Grass tufts (3–30 m strip) | ~15k | 4 | ~60k |
| Rocks (3 variants, ≥5 m) | ~300 | ~60 | ~18k |
| Fence posts+rails (along fenced stretches) | ~800 posts | ~12 | ~10k |

**Draw calls:** species-rings (~10) + grass 1 + bushes 1 + rocks 2 + fence 2
≈ **16**, +~8 shadow pass (near casters only). Veg ≈205k tris + 45k terrain
fits a 300–500k Chromebook frame at 720p, pixelRatio ≤1.25; step grass `count`
down first if frame time slips. Sector-split only if profiling demands it.

## Sources opened
- [Forest budget](https://digitalgarden.si/blog/threejs-forest-performance-budget/) · [1,600 trees LOD/impostors](https://dev.to/alicia_lu/1600-trees-in-threejs-mesh-lod-and-816-view-impostors-measured-3k75) · [FoliMesh forest](https://folimesh.com/blog/threejs-forest-performance)
- [Transparency/sorting](https://www.3d-asset.com/guides/threejs-transparency-sorting-renderorder-depthwrite/) · [Shengyu forest](https://shengyugames.com/devlog/three-js-forest-scene) · [Grass guide](https://threejsresources.com/guides/grass) · [Alpha coverage](https://vidar.games/posts/tree-alpha-coverage/)
- [Triplanar splat](https://gamecrew.ai/techniques/three/triplanar-terrain-splat-and-atmosphere) · [Cinevva budgeting](https://cinevva-site.pages.dev/blog/2026-02-25-open-world-browser-part-05-budgeting-the-pretty) · [Terrain shader](https://www.shanebrumback.com/articles/threejs-terrain-lod.html) · [threejs-scatter](https://askalice.github.io/threejs-worldgen/scatter/)
- [Structure gauge](https://www.trackopedia.com/en/encyclopedia/railway-system/structure-gauge) · [Tata rail standard](https://products.tatasteelnederland.com/sites/producttsn/files/S3518001-Civil%20engineering%20requirements%20railways.pdf)