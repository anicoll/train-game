# Texture sourcing — CC0 PBR for web (Poly Haven + ambientCG)

Research only, 2026-12-29. Goal: replace the 128–512 px canvas textures in
[src/textures.ts](../src/textures.ts) with photographic seamless PBR sets shipped
under `public/textures/<id>/{diffuse,nor_gl,rough}.jpg` (1k JPG), loaded by
[src/pbr.ts](../src/pbr.ts). No texture files were downloaded for this note;
all sizes below come from the public APIs.

## Licence verdict — both sources pass, with evidence

- **Poly Haven: CC0 1.0, blanket.** Licence page opened:
  <https://polyhaven.com/license> — "Our assets are all licensed as CC0 …
  You can use our assets for any purpose, including commercial work. You do
  not need to give credit … You can redistribute them." Per-asset pages
  follow the same terms, e.g. <https://polyhaven.com/a/gravel>.
- **ambientCG: CC0 1.0, blanket.** Licence page opened:
  <https://docs.ambientcg.com/license/> — "All ambientCG assets are provided
  under the Creative Commons CC0 1.0 Universal License … You can include the
  raw files in your project, for example a video game." Attribution is
  appreciated, not required. Per-asset short link: `https://ambientcg.com/a/<Id>`.

**Eligible.** No unclear / NC / NoAI labels were found on either source for the
assets below. Traps that *would* disqualify a lookalike source (CC-BY-NC,
editorial-only, "no redistribution", AI-training bans stapled onto a CC0 claim)
do not apply here — but re-check the licence page if a third source is ever
added. Two practical traps do apply even within CC0:

1. **Normal orientation.** Poly Haven ships both `nor_gl` (OpenGL, +Y) and
   `nor_dx` (DirectX, −Y). Three.js needs **nor_gl**; using nor_dx inverts the
   relief. `pbr.ts` already loads `nor_gl.jpg` — keep it.
2. **Format bloat.** Poly Haven EXR/PNG maps are 5–20× the JPG size and
   ambientCG sells whole ZIPs (see below). Ship 1k JPG only; never EXR/PNG
   to GitHub Pages.

## Download mechanics

Poly Haven (preferred — per-map direct files, no unzip step):

- Metadata/sizes: `https://api.polyhaven.com/files/<slug>`
- Direct file pattern:
  `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<slug>/<slug>_<map>_1k.jpg`
  where `<map>` ∈ `diff`, `nor_gl`, `rough`, `ao`, `arm`.
  Example: `…/jpg/1k/gravel/gravel_diff_1k.jpg`.
- Asset page: `https://polyhaven.com/a/<slug>`

ambientCG (fallback — ZIP bundles only, must unzip and discard displacement):

- Page/API: `https://ambientcg.com/view?id=<Id>`,
  `https://ambientcg.com/api/v2/full_json?id=<Id>`
- Download: `https://ambientcg.com/get?file=<Id>_1K-JPG.zip`
  (also `2K/4K/8K-JPG`, `1K-PNG`, …). Maps inside: `Color`, `NormalGL`,
  `Roughness`, `AmbientOcclusion`, `Displacement` (+ `Opacity` on some).
  A 1K-JPG ZIP is 4–10 MB *before* discarding half its contents, versus
  ~1–3 MB for the same maps as loose Poly Haven JPGs. Prefer Poly Haven;
  use ambientCG only if a specific look is missing there.

Both libraries' sets are seamless/tileable by construction (stitched
photogrammetry). Poly Haven also publishes a true-world tile size per asset
(`dimensions`, mm) — use it for repeats (below), not trial-and-error.

## Findings by surface (1k JPG sizes, MB, from `api.polyhaven.com/files/<slug>`)

Maps available on every Poly Haven pick: Diffuse, nor_gl (+ nor_dx, ignore),
Rough, AO, packed `arm` (AO+rough+metal), Displacement. Table gives
diff/nor/rough at 1k; 2k sets run ~4–5× larger (e.g. grass_ground 15.3 MB /
asphalt_03 19.8 MB for diff+nor+rough+ao) and are not shippable here.

- **Grass/meadow — `grass_ground` (2.51 m tile).** diff 0.88 / nor 1.31 /
  rough 0.33 / ao 0.97. Clean meadow green, the right default ground.
  Alt: `leafy_grass` (diff 1.20 / nor 1.47) is messier/debris-heavy — avoid
  as the base plane. Seamless; large-scale hue patchiness still repeats at
  very low repeat counts, which the current world-space dirt blend in
  `world.ts` already masks.
- **Gravel/ballast — `gravel` (2.0 m tile).** diff 0.93 / nor 1.53 /
  rough 0.44 / ao 0.97. Dark compacted stones with dirt — reads correctly as
  ballast at trackside distance. Alt: `gravel_ground_01` (3.0 m tile;
  diff 0.95 / nor 1.31 / rough 0.38) is lighter/cleaner; pick one, not both.
  Seamless; repeat is strongly directional along the track, so keep
  `repeat.x = 1` across the bed and tile fast along its length.
- **Dirt — `dirt` (2.0 m tile).** diff 0.73 / nor 1.20 / rough 0.25 /
  ao 0.71. Already wired as the slope-blend dirt layer. Alt `dirt_floor`
  (0.90/1.17/0.39) is near-identical — don't ship both.
- **Concrete — `concrete` (4.0 m tile).** diff 0.54 / nor 0.11 / rough 0.22 /
  ao 0.37. Exceptionally cheap (flat, low-frequency) and already used for
  sleepers, platforms and tunnel walls. Alt `concrete_pavement` (1.8 m;
  0.93/1.18/0.48) shows slab joints — better for platform tops only if joints
  are wanted; as a second concrete it doubles cost for little gain.
- **Asphalt road — `asphalt_03` (2.05 m tile).** diff 0.79 / nor 0.97 /
  rough 0.59 / ao 1.06. Worn dark asphalt for crossings/roads. Alt
  `asphalt_02` (3.0 m; 0.73/1.24/0.54) is equally fine. Seamless; tire-polish
  streaks repeat if stretched — keep texture square in world space.
- **Brick — `brick_4` (0.5 m tile!).** diff 0.33 / nor 0.33 / rough 0.34.
  Cheapest mask in the set, but the 0.5 m tile means a station wall needs
  repeat ≈ 12×4 for true brick scale; at repeat 3×1.6 (current code) bricks
  render ~4× too large. Alt `red_brick` (1.4 m tile; 0.77/1.05/0.18) or
  `brick_wall_02` (2.0 m; 1.03/1.12/0.39) read better at architectural repeats.
  Seamless either way; mortar grid makes any half-tile repeat obvious —
  use integer repeats on walls.
- **Plaster/render — `painted_plaster_wall` (2.0 m) + `grey_plaster_02`
  (1.0 m).** Painted: 0.69/0.90/0.35. Grey: 0.77/0.64/0.63. Both verified on
  Poly Haven. Two plasters are a luxury; one tinted via material `color`
  (as `scenery.ts` already does) covers houses + stations. Seamless, forgiving.
- **Wood planks — `dark_wooden_planks` (2.0 m tile).** diff 0.70 / nor 0.66 /
  rough 0.67. Weathered dark planks for sleepers-adjacent timber, fences,
  sheds. Alt `wood_planks` (1.5 m; 0.61/0.65/0.30) is paler/cleaner.
  Directional grain: repeats must stay integer along the plank run or ends
  will show a hard seam.
- **Roof tiles — `clay_roof_tiles` (4.0 m tile).** diff 0.88 / nor 1.10 /
  rough 0.31 / ao 0.65. Terracotta clay tiles, already wired for station and
  house roofs. Alt `roof_tiles` (2.0 m; 1.11/0.88/0.92) is greyer. Tiles are
  a hard pattern: use integer repeats and expect visible tiling on large
  roofs — break it with ridge caps / varied roof tint instead.
- **Rusty metal — `rusty_metal` (1.5 m tile).** diff 0.58 / nor 0.42 /
  rough 0.21 / ao 0.32 + `arm` 0.13. Mild rust over steel — bridge girders,
  crossing gear, shed cladding. **Not yet in `public/textures/` — this is the
  one gap in the current set.** Alt `metal_plate_02` (0.63/0.18/0.91 + metal
  map) is cleaner plate with rivets; rusty_metal alone is enough at game
  distance. For metalness, tint via `arm` G/B channels or just set
  `metalness ≈ 0.6–0.85` + roughnessMap — `pbr.ts` hardcodes `metalness: 0`,
  so rust currently reads as matte paint. Flag for the materials pass.

ambientCG equivalents (all CC0, 1K-JPG ZIP sizes from asset pages):
`Grass006` 10 MB, `Gravel035` 10 MB, `Asphalt012` 8 MB, `Concrete030` 7 MB,
`Plaster001` 7 MB, `Wood045` 5 MB, `Bricks097` 5 MB, `Rust009` 7 MB,
`RoofingTiles013A` 4 MB, `Ground110` (dirt) 10 MB. Useful as visual backups,
but each ZIP costs 3–5× a Poly Haven loose-file set. Recommendation: buy
nothing from ambientCG unless a Poly Haven pick photographs wrong in-engine.

## Shopping list (ship these; ≈17.4 MB raw JPG → ~10–12 MB shipped, see note)

Rule: diffuse + nor_gl everywhere; rough only where specular variation is
visible at driving distance (ballast, asphalt, concrete, roof). Elsewhere use
scalar `roughness` — invisible saving of ~0.3 MB × 6 sets.

| # | id (Poly Haven slug) | use | maps shipped | 1k JPG MB |
|---|---|---|---|---|
| 1 | `grass_ground` | meadow ground | diff+nor | 2.19 |
| 2 | `gravel` | ballast bed | diff+nor+rough | 2.90 |
| 3 | `dirt` | slopes/cuttings blend | diff+nor | 1.93 |
| 4 | `concrete` | sleepers, platform, tunnel | diff+nor+rough | 0.87 |
| 5 | `asphalt_03` | roads, crossings | diff+nor+rough | 2.35 |
| 6 | `brick_4` | station walls | diff+nor | 0.66 |
| 7 | `painted_plaster_wall` | houses (tinted) | diff+nor | 1.59 |
| 8 | `dark_wooden_planks` | timber, fences | diff+nor | 1.36 |
| 9 | `clay_roof_tiles` | roofs | diff+nor+rough | 2.29 |
| 10 | `rusty_metal` ★add | bridge, gear, cladding | diff+nor+rough | 1.21 |
| | **Total (10 assets)** | | | **≈17.4 raw → see note** |

Correction to the headline: full diff+nor(+rough) JPG sums to ≈17.4 MB, over
the ~15 MB target. Two honest ways under it: (a) drop `rough` on ballast/
asphalt too and lean on scalar roughness → 15.5 MB; (b) re-encode diffuse+
normal to WebP q≈82 (normals tolerate it at distance) → ≈9–11 MB shipped.
Current `public/textures/` is 17 MB across 10 folders (some folders already
omit rough and 404-fallback to white in `pbr.ts` — remove those requests
rather than shipping placeholder files). Recommended final: list above minus
`grey_plaster_02` entirely (tint `painted_plaster_wall` grey instead; saves
~1.4–2.0 MB), WebP-encode, land ≈10–12 MB. Keep 2k for nothing; 1k at ≤3 m
tiles already exceeds the old canvas textures by 4–8× linearly.

## Three.js usage (matches `src/pbr.ts`)

```ts
// per set — already the pbr.ts contract; keep it
map.colorSpace = THREE.SRGBColorSpace;        // diffuse ONLY
normalMap.colorSpace = THREE.NoColorSpace;    // linear (default)
roughnessMap.colorSpace = THREE.NoColorSpace;
wrapS = wrapT = THREE.RepeatWrapping;
anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
normalScale.set(0.85, 0.85);                  // hides JPG normal noise
```

- **Repeat from tile size, not feel:** `repeat = surfaceSize / tileSize`.
  E.g. 2.4 km ground loop at 2.51 m tiles ⇒ repeat ≈ 950 over the whole
  plane — instead repeat per-geometry with modest counts (current ground
  uses 220×220, i.e. ~11 m per tile on its segment — acceptable, slightly
  soft). Ballast: 1 across × (length/2 m) along. Platform (96 m × concrete
  4 m tile): 24×1, not 8×1. Brick wall 8 m wide at 0.5 m tiles: 16×N.
  Integer repeats on brick/roof/planks; fractional is fine on grass/gravel.
- **Anisotropy 8** is the big win at cab-view grazing angles (ground, ballast,
  road stretch toward the horizon); 4 (old canvas default) shimmers. Cost is
  negligible on one mipmapped 1k set.
- **No AO/displacement/arm maps** in v1: AO bakes are already inside the
  diffuse+normal at this scale; displacement needs subdivided geometry the
  game doesn't have. Add `arm`-derived roughness/metalness only for
  `rusty_metal` if the materials pass wants true metal.
- **Mipmaps + sRGB:** leave `generateMipmaps` on (default for JPG loads) —
  disabling them was what made the canvas textures crawl/shimmer.
- **Licence hygiene:** keep a `public/textures/CREDITS` (or ATTRIBUTION.md)
  listing slug + "Poly Haven, CC0" per folder. Not legally required under
  CC0, but it's the audit trail if anyone later questions a texture's origin.
