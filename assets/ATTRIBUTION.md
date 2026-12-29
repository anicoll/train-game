# Asset attribution

All photographs/textures in `public/textures/` are from Poly Haven
(https://polyhaven.com), released under CC0 ("No rights reserved") — free for
commercial and non-commercial use without attribution. Listed here for record:

| Folder | Poly Haven asset | Maps shipped (1k) |
| --- | --- | --- |
| grass_ground | Grass Ground | diffuse, nor_gl, rough |
| gravel | Gravel | diffuse, nor_gl, rough |
| asphalt_03 | Asphalt 03 | diffuse, nor_gl, rough |
| concrete | Concrete | diffuse, nor_gl, rough |
| brick_4 | Brick 4 | diffuse, nor_gl |
| dark_wooden_planks | Dark Wooden Planks | diffuse, nor_gl |
| clay_roof_tiles | Clay Roof Tiles | diffuse, nor_gl, rough |
| dirt | Dirt | diffuse, nor_gl |
| painted_plaster_wall | Painted Plaster Wall | diffuse, nor_gl |
| grey_plaster_02 | Grey Plaster 02 | diffuse, nor_gl |

Source API: https://api.polyhaven.com/files/<id> (1k jpg diffuse / OpenGL
normal / roughness). Originals (all formats) were fetched to the git-ignored
cache `assets/incoming/textures/`; only the web-shipped subset above is
committed, under `public/textures/`.

Concept frames in `concept/` were generated for this project as art targets
and are not shipped in the game build.

## Models

| Folder | Poly Haven asset | Notes |
| --- | --- | --- |
| models/boulder_01 | Boulder 01 | CC0 scan, single material; shipped decimated offline 66k → 1.6k tris (97.6 KB bin) — the full scan cost more per boulder than the rest of the scene; used sparingly (7 clones) |

Scanned fir/pine/island trees from Poly Haven are 400-900 MB uncompressed in
the source bundles; they are deliberately NOT shipped until a decimation +
meshopt pipeline exists (research/models.md). Procedural/card vegetation
stands in meanwhile.
