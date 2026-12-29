# Track infrastructure — research for photographic Three.js rebuild

UK-flavoured standard gauge. Dimensions in metres unless stated. Sources at end.

## 1. Rail profile and the glinting top

Gauge **1.435 m between inner rail-head faces** (centres ±0.7175 m). Use **60E1 (UIC60)**: height **172 mm**, head width **72 mm**, foot **150 mm**, web **16.5 mm**, 60.21 kg/m. Older 54E1 is 159/70/140 mm — visually identical, so standardise on 60E1. Pad + baseplate add ~30–45 mm above sleeper top (rail-top ≈205 mm above sleeper top on concrete).

Cheap modelling:

- **Sweep a simplified 12–16 point profile along the track spline** (crowned head = 3 points). A few hundred triangles per 100 m. `ExtrudeGeometry` only suits straights; a hand-built `BufferGeometry` ribbon along the spline curves correctly. Reuse this generator for ballast, cess and troughs.
- **Split materials by face — this is the glint.** Web/foot/sides: rusty brown, roughness 0.55–0.75, metalness ~0.85. Crown strip: polished by wheels, `metalness 1.0, roughness 0.12–0.25` plus a **scene environment map (PMREM sky/HDRI)** so a specular streak sweeps along the rail as the camera moves. That streak sells realism more than any texture. Optional: lengthwise streak roughness map; `MeshPhysicalMaterial` anisotropy if available.
- Paint rust weep under the foot onto sleeper/ballast textures, not geometry.

## 2. Sleepers

|  | Concrete (default) | Wood (heritage/secondary) |
|---|---|---|
| Size | 2.60 × 0.28 × 0.235 (range 2.50–2.60 long, 0.20–0.24 deep) | 2.60 × 0.25 × 0.13–0.15 |
| Spacing | **650 mm** main line (~1,540/km); 600–700 secondary | 650–700 mm |
| Look | Pale grey, cast rail seats/shoulders | Near-black creosote, grain along length, end cracks |

One **`InstancedMesh`** per type = one draw call for thousands (official Three.js pattern). Jitter per instance: `setColorAt` ±10%, rotation ±0.3°, lateral ±5 mm. A box suffices at speed; put rail seats, pads and Pandrol-style clips in the **top-face texture**, not geometry. Optionally one extra instanced dark baseplate/pad block per rail seat. Textures: concrete grey noise + roughness; wood long-grain albedo + crack bump, 512² tiles.

## 3. Ballast

UK research profile: **300 mm deep** (200 mm light lines), **400 mm shoulder** beyond each sleeper end, slope **1V:1.5H**; ballast packed roughly level with sleeper tops between sleepers. Cross-section: top flat 2.60+2×0.40 = **3.4 m**, slopes fall 0.30 over 0.45 → base ≈**4.3 m**. Build per-track ribbons; at double-track centres (3.4–3.7 m) shoulders merge naturally.

- Extruded trapezoid ribbon with tiled angular-stone albedo+normal+roughness (stone 31–63 mm, repeat ~3 m so stones render ~50 mm). Fouling gradient — darker/flatter cess, greyer shoulders — via vertex colour by lateral offset or a wide ribbon texture.
- **Instanced scatter rocks near camera only:** squashed icosahedra (detail 0), 25–60 mm, ~2–5/m² within ~15 m of centreline. Beyond that, normal-mapped texture carries it. Biggest texture/geometry saving available.
- Cess weeds: later alpha cards; dirty green-brown texture tint suffices for v1.

## 4. Trackside furniture

Cheap boxes whose rhythm sells scale:

- **Four-aspect colour-light signals**, head top→bottom: **Green / Double Yellow / Single Yellow / Red**; sequence toward a red is G→YY→Y→R. Post + ladder + head, ~200 mm lenses (emissive per aspect + glow sprite), backing board, ID plate, lens hoods. Spacing ≈ half braking distance: ~800–1,200 m main line. Gantry where lines multiply.
- **AWS ramp:** flat yellow box in the four-foot, **≈183 m (200 yd) before each colour-light signal** — a strong UK tell.
- **TPWS grids:** dark loop frames in the four-foot — overspeed pair 50–450 m before the signal, train-stop grid at the signal. Flat dark geometry, high enthusiast recognition.
- **Posts:** white mile/quarter-mile posts every ~402 m (black top/numbering) and **gradient posts** ("1 in 263") at grade changes. One instanced post, canvas-texture variants.
- **Cable trough route:** lidded concrete troughs in the cess, units ~190–280 mm wide × 130–240 mm deep, 2–3 side by side (~0.6–0.9 m route), lid joints every ~1 m. Long low ribbon + jointed texture; break at crossings/bridges.
- **Cess path:** ~0.8–1.5 m flat gravel/dirt strip outside the shoulder carrying troughs — include in the wide ribbon.
- **Fencing:** post-and-wire (posts 3–4 m, 3 strands, 1.1–1.3 m high) rural default; mesh panels ~1.8 m near stations/cuttings; steel palisade 2.4–3.0 m at depots/bridges. Instanced posts + wire lines, or alpha-textured ribbon for palisade/mesh by distance. Run continuously — it hides the world edge.
- Lineside cabinets, cable runs: one-box scatter, high value.

## 5. Level crossings (UK automatic half-barrier)

- **Barriers:** alternate red/white bands **≈600 mm** long, depth 125 mm at midpoint → 75 mm at tip; lowered top ≥**900 mm** above road, clearance ≤1.0 m; tip to within ~800 mm of carriageway centre (≥3 m exit gap). Grey pivot cabinet + counterweight; boom lifts ~85°.
- **Wig-wags:** twin alternating flashing reds (~1 Hz) on approach posts with preceding steady amber, plus white **St Andrew's cross** and triangular warning sign. Emissive toggling only.
- **Road markings:** white **stop line** across approach lane ~1 m before barrier, centre/edge lines, yellow criss-cross box over the track panels. Flush crossing panels between rails, road ramping to rail level. Add barrier cabinets, phone box, pedestrian zig-zag fences, worn paint via texture.

## 6. Tunnels

- **Portal:** brick/stone/concrete headwall + wing walls + parapet coping + date stone, cutting slopes behind, drainage channel, fence returns. One profiled extrusion + masonry texture.
- **Lining:** precast rings **1.0–1.5 m wide**, **5–8 segments + key**, 150–275 mm thick. Model as tube along alignment with texture carrying ring joints and **staggered radial segment joints** (offset alternate rings) + bolt pockets — real segment geometry only matters at the portal face. Old brick tunnels: stretcher-bond texture, sootier.
- **Walkway:** ≥**0.8 m** wide (0.8–1.2 typical), at rail-top level or higher, ≥**2.25 m** headroom, handrail 0.8–1.1 m above walkway (TSI SRT, >1 km tunnels). Ribbon strip + handrail line.
- **Refuges/exits:** recessed niches every ~100–250 m in older tunnels; modern emergency exits/safe areas every **1,000 m**, exit signs ≤50 m apart. Dark recess boxes + signs at ~200 m spacing read best.
- **Services:** wall luminaires every ~10–25 m (emergency lighting ≈1 lux at walkway — dim pools, not floods), cable brackets high on wall, side drainage channel, ring-number plates. Fog + sequential light pools sell depth.

## Prioritised build list (realism per triangle)

1. **Swept 60E1 rail** (172/72/150 mm, gauge 1.435) with polished crown + env-map glint. ~200 tris/100 m/track.
2. **Ballast ribbon** (3.4 m top, 1:1.5 shoulders, 300 mm deep), stone normal tiles + near-field instanced rocks.
3. **Instanced sleepers** at 650 mm (concrete 2.60×0.28×0.235 / wood 2.60×0.25×0.14), jittered; fastenings in texture.
4. **Four-aspect signals + AWS ramp at −183 m + TPWS grids**, correct order/colours.
5. **Cable troughs + cess strip** continuous ribbons.
6. **Fencing**: post-and-wire instanced; palisade ribbon near structures.
7. **Crossing kit**: barriers (600 mm bands, 0.9 m lowered), wig-wags + cross, stop line/box markings.
8. **Mile/gradient posts** every ~400 m and at grade changes.
9. **Tunnel portal + ring-textured lining** (1.0–1.5 m rings), walkway ≥0.8 m + rail, niches ~200 m, lights 10–25 m.

## Sources opened

- British Steel rail profiles datasheet — britishsteel.co.uk (60E1 dimensions above)
- Univ. of Birmingham ballast study (300 mm depth, 400 mm shoulders, 1:1.5; sleeper sizes)
- SignalGlow, *UK Railway Signals Explained* (four-aspect sequence)
- RAIB/RailAdvent reporting + TPWS handbook (AWS ≈183 m; TPWS OSS/TSS grids); Wikipedia *Train Protection & Warning System*
- legislation.gov.uk: Level Crossing Orders (600 mm bands, ≥900 mm, tip ≤800 mm from centre); EU 2014/1303 TSI SRT (walkway/headroom/handrail/exits)
- RailBays, *TBM Bored Railway Tunnels Part 2* (segments per ring, walkway widths)
- Anderton Concrete trough brochure (unit sizes); Network Rail secondary standards summary (650 mm, 300 mm)
- threejs.org docs/manual (InstancedMesh, ExtrudeGeometry, PMREM environment)
