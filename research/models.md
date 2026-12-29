# CC0 glTF model sourcing for a near-photographic browser train game

Licences were checked on opened pages, not snippets. Verdict: **photorealistic CC0 glTF exists for trees, rocks, stumps, grass, shrubs and one bench — and for nothing else in scope.** No CC0 photo-scan locomotive, passenger/freight car, house, or road car exists in any source checked. Those categories must stay procedural, rebuilt to a PBR bar (Section 3). Low-poly CC0 packs ship only under a stylized art pivot, or as distant background fill.

## 1. Ranked shortlist — shippable CC0 models

Poly Haven is site-wide CC0 ([license page opened](https://polyhaven.com/license)); each model offers glTF at 1K–8K. Sizes/tris are as listed on the opened pages; Poly Haven pages shown did not list triangle counts for these, so "not listed" is stated rather than guessed.

| # | Model | Licence + opened URL | Format / size / tris | Realism | three.js integration cost |
|---|---|---|---|---|---|
| 1 | Fir Tree 01 (three tall firs) | CC0, [polyhaven.com/a/fir_tree_01](https://polyhaven.com/a/fir_tree_01) | glTF 1K–8K; tris not listed | Photo-scan conifer, layered needles, bark PBR. Best hero tree available. | High. Decimate + downscale to 1–2K, meshopt. Split into submeshes, `InstancedMesh` per part, alpha-test foliage, double-sided. Generate LOD1/2 or use only near track; distant forest needs impostors. |
| 2 | Fir Sapling Medium | CC0, [polyhaven.com/a/fir_sapling_medium](https://polyhaven.com/a/fir_sapling_medium) | glTF 1K–8K; tris not listed | Photo-scan conifer sapling. | As above, smaller/cheaper; good trackside filler. |
| 3 | Tree Small 02 | CC0, [polyhaven.com/a/tree_small_02](https://polyhaven.com/a/tree_small_02) | glTF 1K–8K; tris not listed | Photo-scan small broadleaf, clustered leaf canopy. One of only two broadleaf specimens found — no variety. | High. Same pipeline; leaf alpha cards dominate draw cost. Use sparingly near camera. |
| 4 | Island Tree 01 | CC0, [polyhaven.com/a/island_tree_01](https://polyhaven.com/a/island_tree_01) | glTF 1K–8K; tris not listed | Photo-scan gnarled coastal broadleaf, dense small leaves. Reads windswept/coastal; wrong silhouette for inland forest at scale. | High, as #3. Hero/vista use only. |
| 5 | Boulder 01 | CC0, [polyhaven.com/a/boulder_01](https://polyhaven.com/a/boulder_01) | glTF 1K–8K; listed download 63.26 MB (bundle); tris not listed | Photoreal weathered boulder, lichen, mineral streaks. | Medium. One decimated mesh (<5k tris), 1K textures, `InstancedMesh` with random scale/rotation. No LOD needed if decimated well. |
| 6 | Dead Tree Trunk 02 | CC0, [polyhaven.com/a/dead_tree_trunk_02](https://polyhaven.com/a/dead_tree_trunk_02) | glTF 1K–8K; tris not listed | Photo-scan decayed log/trunk. | Medium. As #5; instanced along embankments. |
| 7 | Tree Stump 02 | CC0, [polyhaven.com/a/tree_stump_02](https://polyhaven.com/a/tree_stump_02) | glTF 1K–8K; listed download 66.89 MB (bundle); tris not listed | Photo-scan mossy stump, exposed roots, leaf litter. | Medium. As #5. |
| 8 | Grass Medium 01 | CC0, [polyhaven.com/a/grass_medium_01](https://polyhaven.com/a/grass_medium_01) | glTF 1K–8K; tris not listed | Photo-scan dense meadow tuft, "dry" variant included. | Medium-high. Instanced tufts near track only; alpha cutout + sorting cost is the limit. Cap count, fade by distance. |
| 9 | Shrub Sorrel 01 | CC0, [polyhaven.com/a/shrub_sorrel_01](https://polyhaven.com/a/shrub_sorrel_01) | glTF; listed download 20.66 MB; tris not listed | Photo-scan small flowering shrub. Only realistic bush found. | Medium. Instanced, alpha-test leaves; tint variation via instance colour. |
| 10 | Modular Street Seating | CC0, [polyhaven.com/a/modular_street_seating](https://polyhaven.com/a/modular_street_seating) | glTF 4K (use 1–2K); tris not listed | Photoreal urban bench modules, wood/metal PBR. The only realistic station/platform furniture found. | Low. Few instances, `GLTFLoader` as-is after texture downscale. |
| 11 | 3D Tree Stump 001 (ambientCG) | CC0, [ambientcg.com/a/3DTreeStump001](https://ambientcg.com/a/3DTreeStump001); licence at [docs.ambientcg.com/license](https://docs.ambientcg.com/license/) | Page offers HQ zips only: 127 MB (1K JPG) to 216 MB (4K); **no ready GLB on the official page**; tris not listed | Photo-scan stump with ground patch. Redundant with #7. | High. Requires FBX/Blend→glTF conversion and heavy decimation/compression. Only worth it if #7 disappoints. |

**Low-poly CC0 (shippable, but stylized — not near-photographic):**

| # | Model / pack | Licence + opened URL | Format / size / tris | Realism | Integration cost |
|---|---|---|---|---|---|
| 12 | Locomotive Front — Quaternius | CC0 per model page, [poly.pizza/m/WY84FHug9s](https://poly.pizza/m/WY84FHug9s) | FBX/GLTF; tris not listed | Flat-shaded low-poly diesel front. Toy-like next to a photo train. | Low. `GLTFLoader`, tiny. Wheels/bogies not articulated for animation. |
| 13 | Locomotive Passenger Carriage — Quaternius | CC0 per model page, [poly.pizza/m/woQPFlzPHM](https://poly.pizza/m/woQPFlzPHM) | FBX/GLTF; tris not listed | Low-poly coach, flat colours. | Low, as #12. |
| 14 | Pine — Quaternius | CC0 per model page, [poly.pizza/m/79gmlLnweB](https://poly.pizza/m/79gmlLnweB) | FBX/GLTF; tris not listed | Low-poly conifer. | Trivial; instancing-friendly distant forest. |
| 15 | Train Kit (100 assets) — Kenney | CC0, [kenney.nl/assets/train-kit](https://kenney.nl/assets/train-kit) | Kit download (FBX/glTF/OBJ per pack convention); tris not listed | Low-poly trains, track, props. | Low. Individual GLBs are small; needs recolour/PBR pass to sit beside anything photoreal — mixing #1–11 with #12–15 in one frame will clash. |
| 16 | Nature Kit (330 assets) — Kenney | CC0, [kenney.nl/assets/nature-kit](https://kenney.nl/assets/nature-kit) | Kit download; tris not listed | Low-poly trees/rocks/foliage, huge variety Kenney/Poly Haven lacks. | Low–medium. Best distant-forest/LOD source *if* stylized direction chosen. |
| 17 | Car Kit (45 assets) — Kenney | CC0, [kenney.nl/assets/car-kit](https://kenney.nl/assets/car-kit) | Kit download; tris not listed | Low-poly road cars. | Low. Crossing cars only suit stylized look. |
| 18 | Building Kit (80) / City Kit Suburban (40) — Kenney | CC0, [kenney.nl/assets/building-kit](https://kenney.nl/assets/building-kit), [city-kit-suburban](https://kenney.nl/assets/city-kit-suburban) | Kit downloads; tris not listed | Low-poly houses/buildings. | Low. Background massing only. |
| 19 | Stylized Nature MegaKit (116) — Quaternius | CC0, [quaternius.itch.io/stylized-nature-megakit](https://quaternius.itch.io/stylized-nature-megakit) | FBX/OBJ/glTF; tris not listed | Stylized trees/rocks/plants (40 trees, 27 rocks). | Low. glTF ready; still stylized. |
| 20 | Nature & Countryside (65) — GitHub | CC0, [raw README](https://raw.githubusercontent.com/kayquer/nature-countryside-low-poly-3d-models/main/README.md) | GLB, 3.1–606.9 KB, **12–4,650 tris (avg 727)**, 64×64 textures | Retro low-poly, vertex colours. Includes track modules, level-crossing signal, telegraph pole, tunnel portal, farmhouses. | Lowest. Built for thousands of instanced copies. Useful as *shape reference* for crossing/station props even if not shipped. |

## 2. Checked and rejected

- **Poly Pizza (mixed licence — trap).** Per-model licence: opened Quaternius pages (#12–14) say CC0; most Google Poly-era models are CC-BY, and paid Unity Store listings also surface. Never bulk-import without reading each page.
- **Khronos glTF Sample Assets (mixed per model).** Toy Car is CC0 ([raw README/legal](https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/ToyCar/README.md)) but is a *toy*, with clearcoat/transmission showcase materials — licence-clean, realism-fail for a road car. Car Concept is **CC-BY-4.0** ([LICENSE.md opened](https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/LICENSE.md)) — ineligible under a CC0-only bar. Khronos has no train, house, or tree sample.
- **Poly Haven vehicles/architecture.** The [Vehicles & Transport category](https://polyhaven.com/models/vehicles-transport) contains no train and no car body (ship, parts, accessories); architecture is building *elements*, not houses. Its strength is #1–10 only.
- **Mint (mint.gg) "realistic" trains — reject on quality/provenance.** The opened [Green Steam Locomotive page](https://mint.gg/free-3d-models/green-steam-locomotive) claims CC0, 19,872 tris, 2.5 MB GLB, but states the model is AI-generated by Mint from text/reference images, and lists toy dimensions (0.502 × 0.732 × 1.91 m). Uniform ~19k tris across every "realistic" model is a generation cap, not a scan. Not photo-grade; do not ship.
- **Quaternius Modular Train Pack** itch slug 404'd when opened directly; the individually opened Poly Pizza CC0 pages (#12–13) are the verifiable route.

## 3. Categories that must stay procedural — and the bar they must hit

**Train (locomotive, passenger and freight stock): no realistic CC0 exists.** Every CC0 train found is low-poly flat-shaded (#12, #13, #15) or AI-generated toy-scale (Mint). The hero train is also the closest camera object, so it cannot be fudged. Substitute bar: correct real dimensions (~19–22 m loco), beveled bodywork, separate rotating wheelsets in modelled bogies, couplers, roof gear/HVAC, inset window frames with dark low-roughness glass, panel lines/seams and weathering via CC0 PBR texture sets (Poly Haven/ambientCG textures — textures are plentiful CC0 even where models are not), headcode/lights, pantograph if electric. Wheels must turn; bogies must articulate on curves.

**Buildings/houses: no realistic CC0 house exists.** Kenney (#18) is low-poly massing only. Substitute bar: parametric procedural massing (footprint, floors, roof pitch) dressed with PBR facade/roof textures, inset glazed windows, cornices, chimneys, gutters/downpipes, doors; vary via seeded parameters. Distant rows can be texture-fronted boxes — silhouette variety matters more than polygon detail.

**Road cars at level crossings: no realistic CC0 car exists.** Options were a toy (Khronos, realism-fail), CC-BY (Car Concept, ineligible), low-poly (Kenney #17), or AI-generated (Mint). Substitute bar: beveled body + cabin greenhouse, separate wheels, glass, lights, plates; 2–3 variants with colour/material swaps.

**Broadleaf forest at scale: coverage gap.** Only two broadleaf specimens (#3, #4) plus conifers (#1, #2), all single high-poly scans with no LODs. Near-track heroes: #1–4 decimated. Distant forest: procedural billboard/cross-plane trees with leaf alpha cards, or Kenney Nature Kit (#16) under a stylized pivot. Don't scatter 8K scans through a forest.

**Station furniture beyond the bench: procedural.** Only #10 is realistic. Signs, totems, lamps, shelters, fencing and crossing signals are simple extrusions — build them procedurally with PBR materials; use #20's crossing signal/telegraph pole as shape reference.

**Integration pipeline (#1–11):** `GLTFLoader` loads all natively; budget work is optimisation — downscale 8K→1–2K textures, meshopt, decimate to a few thousand tris per instanced prototype, `InstancedMesh` per submesh with alpha-tested foliage, generated LODs/impostors beyond ~150 m. Rocks/stumps/logs/shrubs are cheap; trees/grass are expensive — spend polygons only within sight of the track.
