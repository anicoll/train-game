# Train cab & bodyshell research — rebuild spec

Research only. Baseline in `src/train.ts`/`textures.ts`/`main.ts`: 20 m vehicles,
centres 21.5 m; body = `RoundedBox(2.9,2.55,len,r0.16)` y2.42 + roof box to y≈4.13;
1024×192 canvas side planes with painted windows; plain cylinder wheels r0.5;
cab = dash box + 512×160 gauge canvas + 2 levers + seat; camera anchor
`(0.5,2.78,6.65)`, FOV 63. ACES + PMREM + PCFSoft already set.

## 1. Generic design: 4-car regional EMU, driving trailers both ends

No branding. From opened manufacturer data: Stadler FLIRT (NS) 2820 mm wide /
4120 mm high, ≈15.7–17.5 m cars, bogie wheelbases 2500 motor / 2700 trailer,
wheels Ø920 driving / Ø760 trailer, 1300 mm doors, floors 780 low / 1180 high;
Siemens Mireo 46.56/69.86/89.66 m (2/3/4-car), 610 mm entrance, Jacobs bogies.
UK gauge ⇒ width 2.72–2.82 m.

Per car (local: origin rail-top centre, +z forward, y up):

| Item | Value |
|---|---|
| Body length / centres | 20.2 m / 21.0 m (0.8 m gap; update `offsets`, `trainLength` 86→84) |
| Width / height | 2.82 m / 4.06 m crown |
| Floor / sill | y1.15 / y1.05 |
| Bogie centres / axles | ±6.8 m (±1.3 m axles, 2.6 m spacing) |
| Wheels | Ø0.88 m, axle y≈0.44 |
| Doors | 2/side/car, 1.3×1.95 m, sill y1.05 |
| Gangway | rubber bellows in the 0.8 m gap, recessed 0.15 m |

**Profile, not boxes.** Loft one cross-section along z (best), or extrude it
straight for trailers + a lofted nose wedge on driving cars. Lathe only suits
rotational parts (tyre tread, pantograph shoe, bellows rings). Half-profile
(x,y), mirrored — 24-gon: `(-1.25,0.55)` skirt foot → `(-1.41,0.95)` floor edge →
`(-1.41,2.65)` bodyside → `(-1.32,3.45)` cantrail → `(-1.05,3.85)` roof shoulder
(r≈0.45) → `(-0.55,4.02)` → `(0,4.06)` crown. Window band y2.15–3.05.
Loft stations z: front `+10.1, width×0.92, top 3.70`, `+9.3, ×0.97, 3.92`,
`+8.3, ×1.0, 4.02`, then full profile to a flat rear cap at −10.1. Windscreen
rakes ≈20° from vertical. Tumblehome + roof arc + sloped nose kill the
"rounded box" read in chase view before any texture does.

## 2. Materials (Three r180; PMREM present — set `envMapIntensity` per surface)

Painted aluminium is dielectric paint, **not** metal — current `metalness 0.35`
is a main "toy" tell. `MeshPhysicalMaterial` costs more per pixel (official
docs): use only where named.

| Surface | Material | Settings |
|---|---|---|
| Bodyside paint | Standard (Physical on driving nose only) | metalness 0, roughness 0.42; Physical: clearcoat 0.5, clearcoatRoughness 0.3; envInt 0.9 |
| Yellow front panel | Standard | metalness 0, roughness 0.5, desaturated yellow (§4 canvas) |
| Cab windscreen | Physical Tier A | `transmission 1, roughness 0.06, ior 1.52, thickness 0.02, attenuationColor #cfe4da` — opaque interior shows correctly through the transmission pass from inside. Tier B fallback: `transparent, opacity 0.16, roughness 0.05, clearcoat 1, depthWrite false`, envInt 1.6 |
| Passenger/side glass | Standard, **opaque** glossy (no interior, no sorting cost) | #10191f, roughness 0.08, metalness 0.1, envInt 1.8 + faint sky-gradient canvas |
| Gangway bellows | Standard | #15171a, roughness 0.95, metal 0; 5 ribbed rings |
| Roof/AC pods | Standard | #9aa3a1, rough 0.62, metal 0.15; pods RoundedBox r0.08 + grille texture; insulators = stacked cylinders |
| Bogies/underframe | Standard | frame #24282e rough 0.7 metal 0.55; battery/transformer (fin slats)/air tanks (horizontal cylinders)/conduit TubeGeometry — reads in chase view |
| Wheels/discs (per-axle group, spins together) | Standard | tyre #2e3238 rough 0.45 metal 0.85; disc r0.26×0.04 #6b7178 rough 0.35 metal 0.9; flange = short wider cylinder |
| Desk/binnacle | Standard matte | #2b3036 rough 0.85 metal 0.05 (anti-glare) |
| Seat | Standard | grey-blue/brown fabric rough 0.9 |
| Screens | Standard + emissiveMap | emissiveIntensity 0.7 day / 1.2 night |

## 3. Cab interior from the fixed camera

Camera `(0.5,2.78,6.65)` looks +z, slightly down: desk top (y≈1.55, z8.3–9.0)
fills the lower frame, windscreen (y2.05–3.35, z≈9.9) the upper; anything
behind z6.65 is invisible. Sources: Class 460 manual cab labels (door release,
brake gauge, speedometer, TPWS, AWS sunflower, line volts, GSM-R/CSR) and a
Class 800 cab ride (huge desk, door-CCTV screens beside driver, centre ETCS
screen, ATP screen, raised seat); RSSB RIS-2761-RST Iss.2 + EN 16186-2 require
displays/controls placed for the driving position, glare control, side glazing
for station stops.

**P0 (always in frame)**
- Desk: shelf + binnacle tilted ≈25° to driver, 2.2 m wide, RoundedBox r0.04.
- Central TFT 0.34×0.26 m: large speed + line/target-speed bar (redrawn canvas);
  keep one analogue speedo Ø0.28 m beside it (existing needles can drive it).
- **AWS sunflower** Ø0.07 m at (0.82,2.30,8.62): canvas of 8 black/yellow wedges
  (caution acknowledged) ↔ solid black (clear), swap emissive canvas per event;
  yellow reset button Ø0.035 m below.
- TPWS box beside it: green/yellow/red lamp lenses (emissive toggle) + 2 buttons.
- Levers: keep animated pair at (−0.55/+0.55, base y1.45); add quadrant tick-label
  plates + rubber gaiter cones; power green, brake red.
- Sun visors: 2 smoke panels 0.62×0.42 m at windscreen top (y3.2, z9.7), tilted
  down 30°, opacity 0.35 — strong silhouette against sky.
- Wipers: pivot y2.1/z9.9 at A-pillars, 0.7 m blades; sweep when raining.
- GSM-R: handset 0.05×0.22 m in cradle at left desk end (−1.02,1.95,8.5), coiled
  cord (helix TubeGeometry), keypad panel with green-lit display canvas. Horn
  button (red-ringed) + DRA button on right pod by the power lever.

**P1 (frame edges/storytelling)** — two door-CCTV screens 0.19×0.12 m + TMS
touchscreen 0.30×0.21 m (canvas door view / status blocks); cab side droplights
(y2.3–3.2, z7.4–8.8) with one side slid open (dark recess + seal); external door
mirrors — convex pods at (±1.45,3.0,9.9); driver seat moved **behind** the eye
to z6.15 (currently z7.25 sits in front of the camera): pedestal + bellows,
cushion y1.5, back to y2.45 so only its top edges the frame bottom, armrest
right; label strips under controls, timetable card, pen, mug. P2: second seat,
rear bulkhead — behind camera, simple dark block suffices for chase views.

## 4. Livery: canvas vs material zones — hybrid

Canvas (current): panel lines/numbers/grime anywhere, but 1024×192 over 19.4 m
≈53 px/m mushes in chase view and painted windows look flat. Material zones:
colour edges follow the loft crisply, zero stretch, no detail. **Use zones for
base paint/roof/skirt/yellow front; canvas decal planes** (2 mm offset,
`polygonOffset`) for stripes, numbers, seams, grime.

Side canvas 2048×512/car side (≈102 px/m, `anisotropy 8`): panel seams every
2.5 m (2 px, 30% black), waist rub-strip, door outlines/buttons, window frames
(real inset glass geometry sits over it — parallax + reflections), soot under
roof edge, splash gradient + streaks under windows/skirt. Redraw as greyscale
**roughnessMap** (grime rougher, paint 0.35) — best cheap realism per texture.
Driving-car front: separate 1024×512 canvas (yellow panel, headcode, number).

## 5. Cheap realism tricks, in return order

1. Lofted profile + bevels (r0.02–0.08) on desk/pods/doors — hard edges are the box tell.
2. Panel-gap darkening: 10 mm black strips around doors/windows/gangway.
3. Dark cavity boxes in bogies/gangway/underframe + AO gradient plane under skirt — gaps never show sky.
4. Decals: fleet numbers, door plates, labels, headcode (tiny canvases).
5. `envMapIntensity` on paint/glass (§2) — more than any texture.
6. Grime streaks + roughnessMap; slightly varied tint per window pane.
7. No blob shadows: PCFSoft sun suffices once bogies have side frames.

## 6. Build spec: parts & triangle budget

Merge static geometry by material per car; only doors, levers, needles/screens,
wipers, pantograph, per-axle wheel groups stay dynamic. ≤35 draw calls/car.

| Part/car | Notes | Tris |
|---|---|---|
| Body loft (24-pt × 9 stations + caps) | §1, paint zone | ~900 |
| Nose, windscreen frames/pillars (driving) | yellow + Tier-A glass | ~600 |
| Windows 8/side + seals | opaque glossy | ~400 |
| Doors ×4 (leaf/window/seal/button) | animated | ~1,200 |
| Roof: 2 AC pods, grilles, insulators (pantograph car 2) | roof grey | ~2,500 |
| Gangway bellows + coupler | rubber | ~1,000 |
| Bogies ×2: frames, spring stacks, axleboxes, 4 axle groups (wheel+disc+flange) | steel §2 | ~12,000 |
| Underframe boxes/tanks/conduit/steps | §2 | ~3,000 |
| **Trailer ≈** / **Driving car** (+ cab §3 P0+P1 ~8,000, +nose) | | **21,600 / ~29,000** |
| **4-car total** | | **≈94,000 tris** |

If slow, LOD bogies/underframe first (chase cam ≈28 m back — keep discs, drop conduit/springs).

## Sources actually opened

- Stadler FLIRT NS datasheet: https://www.stadlerrail.com/api/docs/x/3145dc2e7e/flirt_ns_en.pdf
- Siemens Mireo MDSB datasheet: https://assets.new.siemens.com/siemens/assets/api/uuid:8dc0822c-2a32-40d8-9cbc-09ae26f50370/siemens-mobility-mireo-mdsb-data-sheet.pdf
- Three.js `MeshPhysicalMaterial` docs: https://threejs.org/docs/pages/MeshPhysicalMaterial.html
- RSSB cab-design project (RIS-2761-RST Iss.2): https://www.rssb.co.uk/track-record-library/designing-better-train-driving-cabs
- Rail Magazine Class 800 cab ride: https://www.railmagazine.com/news/rail-features/what-s-it-like-in-the-cab-of-an-iet
- Also via search: EN 16186-2:2017 desk standard; Class 460 operating-manual cab layout; Hitachi AT200 (23 m cars, gangways).
