# Playtest log — Little Conductor Line

Build hash (sha256 over sorted dist files, path + NUL + contents):
`3bbbd97dfc476fbeb6820b0c0f8c09841aac5e07ac3abbd6bbdfa66b6cc79984`
(dist 800K total; JS 571K / 150K gzip; Blood sim.wasm 3.2K)

Mode: full-mode attempted, small-mode delivery (see direction.md waivers).
Critic evidence below is from driving the real build in headless Chromium
(system Chromium, SwiftShader WebGL) with CDP keyboard/mouse input — the same
public controls a player uses. Headless fps is far below a real GPU, and game
time dilates (dt clamp 0.05s), so speeds in the probe run low; positions,
state transitions and DOM readouts are the evidence, not lap times.

## Verified rounds (probe: /tmp/train-probe/probe.mjs + probe2.mjs)

Round 1 — title → timetable → drive → brake → chase:
- Title screen renders over live 3D (orbit camera at Sunnybrook) ✓ screenshot 01
- Clicking Timetable Ride starts cab view, coach "Push the POWER lever up to go!" ✓ 02
- ArrowUp nudges power; tutorial advances to "Push POWER again — feel the speed!" ✓
- ArrowDown braking returns speed readout to 0 ✓
- C cycles to chase view; station card shows Oakham, 527 m ✓ 05

Round 2 — serve / tunnel / crossing (?s= start-offset param, documented debug):
- Stopped in Oakham zone + Enter opens doors: passengers 0→5, stars 0→2,
  DOORS button active, station card turns green ✓ 06
- Lights (L) on before tunnel; headlight cone + spot illuminate the bore,
  tunnel fixtures and portal hill visible from cab ✓ 07
- At crossing: barriers lowered, cars queued both sides, signals present,
  coach prompts horn ✓ 08

Blood core:
- `blood test` 7/7, `blood check` ok, `blood lint` 0 findings (v0.0.26)
- WASM built locally (wasm-ld 23.1.7 extracted to /tmp) and exercised in Node:
  exports memory/tg_step/tg_stars/tg_version; tg_version()=26; tg_stars(3)=3;
  tg_step accelerates per physics (accel 1.15 at full power, v=0) ✓
- In browser the HUD badge reads "Blood/WASM sim core v0.0.26" — the shipped
  page really runs the Blood module, TS mirror only as fallback ✓

## Defects / polish debt (next slices, not blockers)
- Ground texture still reads patchy/quilted at distance; soften further.
- Cab dash face labels (SPEED/POWER/BRAKE) sit partly under the HUD buttons.
- Cab side walls are plain slabs; add window frames/handles later.
- Distant skyline is very fog-pale from the south loop (intended haze, watch).
- No full-loop timetable completion timed in probe (headless dilation);
  win overlay path is code-reviewed but not yet driven end-to-end.
- Audio is synthesized and starts on first gesture; not audible in headless
  evidence (speaker check needed on a real device).

## Gate card (self-assessment, small-mode slice)
- Playable core loop (drive → stop → doors → passengers → stars): PASS (browser)
- Tunnels + lights, horn + crossings with traffic: PASS (browser screenshots)
- Blood/WASM core shipped and running: PASS (Node + browser badge)
- Realistic look (sky/sun/trees/town/skyline/rain): PARTIAL (rain toggle wired,
  not screenshot-verified; terrain patchiness above)
- Full-mode AAA gates (concept sheets, sourced models, 8/10 critic waves,
  trailer): WAIVED in direction.md — not claimed.

## Visual overhaul V1 (this build)
Build hash: `57c2ca9fed9b25ae81d20c9e1f28e24c6018e005431d0bdde555c126a99d171f` (supersedes the hash at top of this file)
- Research wave: research/renderer.md, textures.md, models.md,
  vegetation-terrain.md, track-infra.md, train-cab.md; concepts in concept/01-08.
- Sky addon PMREM (environmentIntensity 0.45) under a controlled gradient dome
  (physical Sky washed near-white at our sun elevation under ACES — empirical);
  FogExp2 0.00065, exposure 0.65, sun 3.0, hemi 0.25, texel-snapped +/-65 m shadows.
- CC0 Poly Haven PBR (grass/gravel/asphalt/concrete/brick/wood/roof/dirt/plaster)
  on terrain (slope/dirt blend shader), 60E1-profile rails, concrete sleepers,
  ballast, roads, tunnel concrete, houses with instanced windows.
- Trees: merged 3-blob canopies with leaf-noise texture + wind; tiered conifers;
  9,000 instanced grass tufts along the line. Train paint: metalness 0 clearcoat.
- Browser evidence (headless Chromium, real key/mouse input): zero console errors;
  title/cab/chase screenshots compared against concept/01,02,04,05. Remaining
  tells queued for V2/V3: blob-tree silhouettes, terrain flatness at distance,
  skyline solidity, train still rounded-box based (lofted EMU spec next).

## Visual overhaul V2 — train (this build)
Build hash: `e1b3c35251f1088a8a7a641a64886f257e7d1006de4c6c8045830f085efe5eed`
- Lofted 24-point profile EMU (20.2 m cars, tapered noses both driving ends),
  merged bogies with spinning per-axle wheel/disc/flange groups, underframe
  boxes/tanks/fins, gangway bellows, roof AC pods + pantograph.
- Livery: paint zones (clearcoat, metalness 0) + 2048x512 decal (panel seams,
  door outlines, grime) under real opaque-gloss glass windows.
- Cab P0 per research/train-cab.md: live TFT speed screen, analogue needles,
  AWS sunflower, TPWS lamp, animated levers with gaiters, sun visors, wipers
  (sweep in rain), GSM-R handset, door-CCTV screens, seat behind eye point.
- Single reverser control shipped separately (PR #3): push back to brake.
- Browser evidence: cab view through windscreen with TFT/AWS/wipers in frame;
  trackside profile vs concept/05. Zero console errors.

## Visual overhaul V3 — scenery (this build)
Build hash: `51de20752480cd84e5fa5c5b66a9b1a052365b677f1a1889651278a803edef9e`
- Alpha-card trees (3 crossed leaf cards + trunk, wind) in near/mid rings;
  blob trees pushed to far field only. Poly Haven CC0 boulder scans (7 clones,
  66k tris each, frustum-culled) along the line. Scanned fir/pine deferred:
  source bundles are 400-900 MB uncompressed, need decimation pipeline.
- Colour-light signals at station exits (red while doors open, green to go),
  platform fencing, tunnel lining ring ribs, crossing yellow-box hatch +
  stop lines, asphalt roads.
- Browser evidence: crossing chase (hatch, waiting cars, roof pods), trackside
  card trees, serve still 5 pax / 2 stars. Zero console errors.

Hash provenance note: the V3 hash above used default-locale `sort`. With
`LC_ALL=C sort -z` the same dist/ hashes to
959822e5d1e1f9064580961610d48e048a474370ee4776dc507e55c4c7f0f029 (critic A's
recomputation). Use LC_ALL=C for future hashes:
`find dist -type f -print0 | LC_ALL=C sort -z | while IFS= read -r -d '' f; do printf '%s\0' "${f#dist/}"; cat "$f"; done | sha256sum`

## Station + tunnel fix round (operator report: train drives through
## stations, 3rd station bad, tunnel reads as driving into the mountain)
Build hash: `731082e873f304575d48457188f858d888bab84559fbaf4a0dd62215af1df71b`

Root causes found by measurement (route L=2107.6 m):
- Stations were one rigid group pitched at the centre tangent. Riverton's
  track heading changes 29° across the platform: the straight platform
  diverges 19.2 m from the curve (13.8 m at the train's rear), so cars
  ploughed through platform/canopy/signs. Rebuilt curve-following:
  platform (s+46..s-110 rel station point), canopy, signs, building,
  benches, fence, signal and passengers all placed per-s along the route;
  platform face 1.9 m from centreline. Boarding targets use the actual
  stopped train position. Stop zone ±40 → ±34 (platform covers it).
- Stop assist was boost-only: braking hard early stopped 55–190 m short;
  braking-only profiles stalled 40–70 m short on upgrades at speed; and
  past the station point the wrapped distance disengaged the assist,
  leaving light brake to run out +38 m. Replaced with a closed-loop
  station assist (brake or gentle power onto the stopping profile,
  signed distance, stays engaged until stopped). Numeric sweep (sim
  formulas, all 4 stations × 30/55/80/100 km/h × brake 0.2/0.4/1.0):
  coach-timed stops worst |err| 4.9 m; braking at 45% of coach distance
  worst 24.7 m — all 96 cases inside the ±34 m zone.
- Clearance sweep (train through every station, 2 m steps): min
  platform-face clearance 0.43 m, signs 0.37 m, canopy edge 0.52 m —
  no clipping anywhere (previously up to 19 m of overlap at Riverton).
- Tunnel: terrain mound + s-window carve cliffed 24 m across the bore
  18–25 m inside each portal (dirt wall in the bore), and the flat-notch
  corridor meant no mountain face at the mouth. Rebuilt: heightfield
  mound removed; hill is a lofted shell following the curve with earth
  curtains at the portal planes; stone headwalls (40 m wide, top shaped
  to the hill profile) with arched holes + arch ring plates; tube
  extended into the headwalls. Hillcrest station moved frac 0.77→0.785
  so its platform no longer ends 6 m from the exit portal.
- Tunnel furniture clearances were also clipping: pantograph top was
  5.86 m rel track vs tube top 5.70 m, ceiling ribs inner 5.25 m, and
  ceiling lamps sat in its path. Pantograph lowered (scaled 0.44 → top
  5.32 m), ribs slimmed/raised (inner 5.57 m), lamps moved to the side
  wall. Measured min train-to-tube 0.25 m, train-to-rib 0.12 m.
- Chase/trackside cameras now stay inside the bore in the tunnel
  (previously clipped through the hill shell and saw the tube exterior).
- Scenery scatter (trees/bushes/boulders/tufts/fields/houses) now
  excludes the tunnel-hill footprint; approxGround matches new terrain.

Browser evidence (headless Chromium, real key/mouse input, zero console
errors; probes /tmp/train-probe/fix-probe.mjs, fix-probe3.mjs):
- Riverton cab/chase/trackside stopped: platform follows the curve
  alongside the train; doors open → 5 passengers board, ★+1.
- Oakham/Hillcrest/Sunnybrook stopped: platform aligned, zone-edge stop
  aligned. Hillcrest platform now ends clear of the exit portal.
- Tunnel approach (98 m and 33 m): brick portal face with arched hole,
  bore with rings/lamps receding — reads as a hole in the hill.
- Tunnel interior (lights on): clear bore, exit daylight hole ahead.
- Exit portal from outside: train emerges beside Hillcrest platform.
- Chase/trackside inside bore: cameras stay in the tube.
- `npm run build` ok; Blood tests 7/7; `npm run perf:check` all six
  viewpoints within budget (calls down vs previous budgets).
Not verified by driving in-browser: headless SwiftShader runs ~1.2 fps
(game time dilates ~17×), so a timed drive-to-stop was not completable
in the probe; stopping accuracy is instead verified numerically above
with the exact sim formulas, and station alignment by stopped shots +
the clearance sweep.

## Expansion setup (2026-12-30, branch feat/freeroam-expansion)
- Interrogation probes (WASM vs TS mirror byte-identical at C=1.5): stop from
  30 m/s = 147.9 m flat / 170.6 m at −0.036 grade; C=2.6 → 106.2 m; C=3.0 →
  96.5 m. Late engage boundary (30 m/s): 125 m @1.5, 70 m @3.0. Stale assist
  divisor stops 4–14 m short at real stations. Full findings in direction.md.
- Blood Browser 0.1.12 installed project-locally (`.blood-browser/`, SHA-256
  verified by its installer, no PATH/rc edits). CDP over playwright-core works
  with `NO_PROXY=127.0.0.1,localhost` (sandbox proxy otherwise breaks loopback
  discovery). WebGL2 context: present. Game drive: main module script execution
  timed out during synchronous world/scenery build — title HUD never appeared,
  screenshot blank dark. Conclusion: Blood Browser is not yet able to drive
  this game; needs chunked async init (#15). Chromium remains render authority.
- Machine at probe time: 6 cores, load average 17 (busy) — perf numbers taken
  now must be repeated on a quieter machine before acting on them.

## Foundation unit (2026-12-30, commit 89f2d10)
- Exact spatial grid for nearestTrack: parity probe 65,920 random points,
  0 mismatches vs brute force (exact d/y/s). Near-track queries ~2× faster;
  far queries fall back to bounded brute force.
- Chunked async init: HUD/title paints first (Play disabled, loading label),
  rAF yields between World/Scenery/Train build steps; `__trainGame` still
  published only when built. Instrumented page-time: HUD 253 ms, PMREM env
  ~3.1 s (largest step), terrain 423 ms, scenery ~700 ms, complete ~4.9 s.
  Wall time-to-ready in Chromium gate ~11–18 s/viewpoint under load 5–7
  (SwiftShader first frames dominate; fps/timing inconclusive).
- Perf gate hardened without raising budgets: dist-size checks (JS gzip
  ≤220kB, raw ≤800kB, total ≤24MB — measured 199kB/727kB/21.7MB), chase +
  trackside viewpoints (363 calls/214,101 tris chase measured), ready-time
  reporting, report-only ladder/CPU-throttle sample (terminated unverified
  under load; enforced exit not yet recorded — counts at all 8 viewpoints
  within existing/new budgets in the report-only run).
- Blood Browser: title + loading label now paint, but first render times
  out (software WebGL draw limits; shader VALIDATE_STATUS false). Harness
  `scripts/blood-browser-drive.mjs` reports UNSUPPORTED exit — honest
  verdict, Chromium remains render/perf authority. Title screenshot ≠
  playable evidence.
- Lead re-verified: `npm run build` ok, `blood test` 7/7. Phases 1–3 not
  yet implemented; no gameplay change in this unit.

## Phase 1: Blood logic + stronger brakes (2026-12-30)
- Blood: BRAKE_DECEL 2.8, stopping_distance, station_assist moved in,
  harsh_band, emergency_release (both-levers-neutral rule after lead review
  caught held-power auto-release), tg_abi=3 (tg_version stays 26), slots
  0–11 frozen, new exports length-checked + ffi.symbols registered.
  TS mirrors identical; WASM tg_step gated on abi≥2, tg_emerg on abi≥3 —
  stale local sim.wasm falls back to mirror with honest HUD label.
- Lead oracle on shipped WASM (old brake×1.5 scaled inputs): service stop
  30 m/s = 101.1 m flat / 110.4 m downhill; emergency = 76.1 m; assist
  landing error ≤0.3 m on grades −0.036/0/+0.036. Blood tests 14/14.
- Browser drives (Chromium/SwiftShader): marker visible moving (amber),
  hidden at standstill; emergency latch stops train, stays latched with
  power held (15 samples), releases at neutral, drives away; Shift works;
  zero page errors. Full-speed station-stop + green marker + harsh toast
  rows unverified in-browser (SwiftShader reached only ~21 km/h);
  pinned numerically by Blood assist-landing test + parity probe (≤1.4%).
  New WASM exports verified via blood test only (no local wasm-ld; CI
  rebuilds). Blood Browser remains UNSUPPORTED (foundation verdict).
- Perf gate: first enforced run timed out all viewpoints under rising load
  (3.9/6.5/7.4, ready-timeout only); rerun at load 1.5/2.6/5.2 PASSED all
  8 viewpoints, counts identical to foundation (337 calls / 201,024 tris
  at start). Ladder-on 4× CPU sample reached tier 4 (SwiftShader fps
  inconclusive for real GPU). ReadyMs 8.0–11.5 s under SwiftShader.

## Phase 2a: track graph migration + ABI 4 physics bridge (2026-12-30)
- Loop re-expressed as 6 interval edges / 6 nodes (4 stations + J-East and
  rejoin placeholders) over the same curve; runtime state TrainLoc
  {edge,s,dir} + signed u; substep clamps to edge remainder and transfers
  inside the 1/120 loop. Scalar route.* survives only as build-time shim.
- Blood ABI 4: tg_step slots 12=reverse, 13=speedLimit (length-checked,
  56 B buffer); signed-v physics with reverse cap 2.5 m/s and per-edge
  limit headroom; legacy equivalence pinned (101.09 m stop from 30 m/s).
  Blood tests 19/19. Host gates tg_step ≥4, tg_emerg ≥3, others ≥2.
- heightAtU seam fixed (2π-integer frequencies): seam jump 1.3e-15,
  max |grade| 0.0375 (was 0.348 spike). Perf gate: all 8 viewpoints OK,
  start −1 call / −40 tris vs Phase 1 (seam scatter delta), budgets untouched.
- Chromium drive: Oakham approach → brake-to-stop in green zone → doors
  serve ★+1, 5 passengers; marker visible in chase; zero page errors.
  Unverified: ABI4 WASM in-browser (mirror path; CI rebuilds), green
  marker colour row, real-GPU timing.

## Phase 2b1: Eastfield switch branch + depot spur (2026-12-30)
- Topology: J-East switch at master s≈717 (through via Riverton 548 m vs
  diverge branch 449 m to rejoin s≈1264), Eastfield station on branch
  (timetable:false; win follows explicit 4-station itinerary), branch
  grade max 0.02, limit 18. Sunnybrook switch to 122.8 m depot spur
  (buffer stop), reverse cap 2.5 m/s Blood-gated at standstill (±0.05 band).
- Switch-aware walks proven numerically (locks at J−50/past+30, behind-
  string rope across crossings and reverse-out to main edge s485.3,
  optimistic vs selected distances). Blood 22/22 (switch/reverse/auto
  truth tables; tg_switch/tg_rev feature-detected, abi stays 4).
- Perf: first run breached start tris (207,506 > 203,800) + oakham from
  branch geometry in view; fixed by halving tuft density within 650 m of
  Sunnybrook (−11.5k tris at start), budgets untouched. Gate then passes
  all viewpoints; branch viewpoints report-only (eastfield 213 calls/
  105k tris, junctionEast 261/143k, depotSpur 148/90k). JS 209kB gzip.
- Browser smoke (zero errors): branch viewpoint renders Eastfield
  platform/track; route panel labels correct; diverge throw applied;
  REVERSE button engages at standstill, lever-up drives u<0.
  Unverified in-browser: full traversals (Eastfield stop+serve, Riverton
  through stop, locked-throw in motion, timetable auto-through drive,
  spur full cycle) — SwiftShader dilates ~16×; substituted with numeric
  graph-walk + Blood evidence. Critic waves must drive these for real.

## Phase 2b2: minimap, junction warnings, speed signs (2026-12-30)
- Route minimap HUD: prerendered SVG from edge samples (stations solid =
  timetable, Eastfield hollow), junction dots green/amber by selection,
  train dot at 10 Hz. Junction banner at ≤200 m with destination preview
  following live selection; ding once per approach. Blood junction_warn +
  overspeed_band truth tables (24/24 total).
- Speed signs: '18' roundel 45 m before J-East diverge side, '30' at
  rejoin merge; shared geometry/materials, no new lights. Overspeed:
  danger speedo + LIMIT badge + rising-edge toast (Blood-pinned;
  unverified in-browser — SwiftShader reached only 5.8 m/s in 150 s).
- Chromium drive: minimap visible cab+chase, dot moves, banner flips
  Riverton→Eastfield on ArrowLeft at ~180 m, signs legible in cab shots.
  Perf gate: all 11 viewpoints within budgets (start 342 calls/196k tris;
  junctionEast 261; eastfield 216). Phase 2 traversals still owe critic
  waves a real drive (see 2b1 note).

## Phase 3a: City branch (2026-12-30)
- Topology: J-City switch at master s=655; city edge 1,369 m (limit 22)
  from J-City to Riverton merge, heights −1.93 → +8.37 → +2.67, grade max
  0.0191, kink 17.3°/10 m, no self-intersection. City Central at apex
  (622.9, 6.5, −493.3) side −1 facing skyline, timetable:true (itinerary
  now 5 stations; win = serve all five). 8 viaduct piers, 2×12 city
  blocks ≥56 m from track. Minimap auto-includes the edge (10 polylines).
- Perf journey (budgets never raised): first gate RED — start calls,
  oakham (370 calls/204k tris), village geoms, junctionEast. Fix round:
  city distance gate 550→250 m (chunks/signs/switch rigs/piers/blocks),
  rail+blade merges, Oakham 400 m scatter disc cut + canopy 20% within
  350 m, Sunnybrook tufts 20%. Lead fix: counted-skip (not redistributed)
  disc-cut for cones/cards/bushes cured tunnelInterior +166 tris.
  Harness fix: perf script relaunches Chromium on failed load and bounds
  every CDP call (long runs lost the GPU/renderer session after
  startChase; trackside MEASURE needs 60 s under shader compile).
  Final enforced run PASS all 14 viewpoints (start 302 calls/139,670 tris,
  oakham 314/147,187, tunnelInterior 313/180,996, startTrackside
  365/175,357, cityCentral 91/28,364; ladder tier 4). Loadavg at start
  5.63/4.82/3.57; SwiftShader fps inconclusive. Visual cost: Oakham
  corridor scatter removed within 400 m.
- Drives: freeroam J-City throw to diverge proven (panel/banner/state),
  City Central + viaduct visuals screenshotted. Unverified in-browser:
  full city traverse + timetable serve chain (numeric walks substitute;
  SwiftShader dilation). Blood 24/24 (no Blood changes).

## Phase 3b: Seaside branch (2026-12-30)
- Topology: J-Sea switch at master s=1900; seaside edge 805 m (limit 16)
  J-Sea→Sunnybrook merge, grade max 0.0141, kink 17.1°, endpoints exact.
  Pier Head (timetable:false) at (−700, −0.87, −5) apex, platform west,
  wooden pier deck on posts over sand/water; lighthouse 99 m clear of
  track (red/white bands, emissive lamp, boulder base). West terrain
  slopes to a −3.5 seabed (mirrored in groundBase/approxGround), water +
  sand planes. Beach passengers: sun hats, summer colours, red spade
  (crop screenshot inspected).
- Drives: J-Sea ArrowLeft throw proven (panel/banner/state + numeric
  walk to Pier Head 413.8 m); doors serve at Pier Head TWICE in-browser
  (HUD stars/pax 1/6 then 2/6). Full traverse unverified (SwiftShader
  dilation; numeric substitute). Sand plane intersects low track bed as
  a beach causeway look — flagged by implementer, accepted visually.
- Perf: run 1 red only on startTrackside (Pier Head rig in view inside
  the 450 m off-loop station gate: 419 calls/328 geoms); gate trimmed to
  400 m → run 2 green all viewpoints (startTrackside 377/287 within
  389/297; seasideApproach 156, pierHead 166, junctionSea 195 calls).
  depotSpur report-only prints 169>166 calls (informational only, does
  not fail gate). Blood 24/24, build ok.

## Phase 3c: Mountain branch (2026-12-30)
- Topology: J-Mtn switch at master s=250 (crossing1 87 m past on through
  arm); mountain edge 1,377 m (limit 18) J-Mtn→Oakham merge, grade max
  0.0111, kink 19.4°, endpoints exact, min self-distance 35.2 m. Outbound
  is the near WNW leg (far-north return; hairpin sketch would cross
  itself/main loop — Jordan argument, verified numerically).
- Tunnel handling generalised to route.tunnels span list (main span
  geometry identical; scatter-exclusion invariance probe 0 disagreements
  on 1.7 m grid). Span 2: 120 m bore, chord deviation 0.53 m. Lake dip
  (−500,−430) mirrored in both height functions; water disc + instanced
  viaduct piers; waterfall rock face + streak plane + foam + mist sprite
  at (−555,−385), 92 m from track. Falls Halt (timetable:false) at
  (−566,−481). Signs 18/30. inTunnel(span2)=true numerically.
- Perf: run 1 red on start viewpoints (tunnel-2 uploads in start frustum
  fringe + lake disc); span-2 complex gated 300 m, disc frustum-culled →
  run 2 green all viewpoints (mountainApproach 174, tunnel2Interior 147,
  fallsHalt 83, junctionMtn 304 calls). Budgets untouched. One string-only
  panel-title fix followed the green run (counts unaffected).
- Drive: timetable through-arm + panel/banner/minimap proven at J-Mtn
  (screenshots inspected by lead: 18 sign, Falls Halt/Oakham buttons,
  mountain line on minimap). Unverified in-browser: diverge throw +
  traverse (drive started inside lock extent), tunnel2/lake/waterfall/
  Falls visuals, lights-star in tunnel 2. Blood 24/24, build ok.

## Phase 3d: Depot shed + liveries (2026-12-30)
- Shed at spur end (24 m side offset, ≈19.5 m from centreline): walls,
  pitched roof, door inset, DEPOT sign, merged crates; gated 250 m with
  spur group. 5 liveries (Classic Teal = exact default colours, Violet,
  Crimson, Sunset Orange, Racing Green) applied to existing shared
  materials (paint/roofMat/accent clones/decal texture regenerated from
  palette — no new meshes/materials on apply, tex count drops by 3).
  Persisted tg_livery, applied at startup; panel shows only stopped on
  spur (keys 1–5 too); pause menu always shows current livery.
  Real bug fixed: invisible toast box swallowed centre-button clicks
  (CSS pointer-events override).
- Drive (zero errors): fresh profile default teal; stop on spur → panel;
  click Violet → tg_livery=1, violet confirmed; reload persists; pause
  menu shows 'Livery: Violet'. Unverified: reverse-off-spur exit row +
  depot toast firing (SwiftShader dilation/throttle).
- Perf: implementer run failed startTrackside geoms 298>297 (shed uploads);
  lead dropped the optional barrels mesh (−1 geometry) → rerun PASS all
  enforced viewpoints (startTrackside 387 calls/184,749 tris/297 geoms,
  at budget). depotSpur report-only 171>166 calls (shed in view there,
  informational). Dist gzip headroom now only ~300 bytes of 220kB —
  remaining units must be JS-frugal. Blood 24/24, build ok.

## Phase 3e: Freeroam jobs + legacy shim removal (2026-12-30)
- Jobs (freeroam only): doors-serve offers (alternating) a carry job —
  origin-flavoured noun (milk crates/parcels/beach boxes/hiking packs/
  crates) to a Blood-chosen destination (never origin/previous, swept
  −20..40 in tests). Accept shows merged crate stack on last carriage
  roof; serve at destination delivers (toast + ding). Blood tg_job
  (abi stays 4, pin 27, priv helpers), 27/27 tests. Browser: offer card,
  accept→crates visible, decline clears, timetable inert — all PASS;
  deliver-in-browser unverified (SwiftShader starves the leg; Blood
  truth table substitutes). Crate mesh hidden unless loaded (perf
  viewpoints upload nothing).
- Bundle: jobs landed at jsGzip 220,798 (+798 over). Lead fix (not a
  budget raise): deleted the legacy scalar route shim — callers migrated
  to loc/edge APIs (locAtS kept slim for ?s=), scalar overloads/getters/
  nearestTrack().s removed, plus pier/profileStrip dedups. Result
  219,316 gzip, ALL 21 viewpoints OK (depotSpur now 166 calls at its
  report-only budget), placements identical bar tangent-yaw ≤0.01 rad
  within 2 m of nodes. Remaining units still need JS frugality.

## Phase 3f: Postcards, photo spots, stamp book (2026-12-30)
- 5 postcards (City Central, Pier Head deck end, Waterfall, Eastfield,
  Falls Halt): one shared geometry/texture (speed-sign star face),
  250 m gated, drive-through collect ≤30 m via Blood collect_pick
  (tg_coll, abi 4/pin 27), tg_postcards persisted. Photo spots x3
  toast-only once per session. Stamps: serve-to-stamp any of 8 stations,
  tg_stamps bitmask, pause-menu stamp book (✓/○).
- Drive (zero errors): Eastfield collect toast + persistence across
  reload, Eastfield stamp + pause book after reload, all 3 photo toasts
  fired; screenshots inspected. Other 4 card collects share the proven
  loop (not each driven). Card spin uncorroborated at ~1 fps.
- Bundle: landed +213B over gzip limit; lead trim moved the
  injectPolishStyles string verbatim from hud.ts into style.css (same
  cascade tail position) → jsGzip 218,258, HUD screenshot verified
  unchanged. Blood 29/29. Enforced perf gate PASS all 21 viewpoints
  (lead run after trim; startTrackside 386 calls/297 geoms at budget).

## Phase 3g: Time-of-day (2026-12-30)
- Freeroam Day/Golden/Night presets lerping sun/hemi/fog/sky/exposure/
  env + lamp/window emissives over 1.5 s in world.updateTod (reused
  temps, no new lights/geometries). Day values captured from the
  pre-change rig and reproduced bit-for-bit (settled values sampled
  live in drive: sun #ffdfae 3.35, hemi 0.34, fog #d9dfd0, exposure
  0.74); Golden and Night endpoints sampled likewise. Night remains
  readable in lead-inspected screenshot (track/platform/lamps visible).
- Pause segmented control freeroam-only; timetable forces Day (locked
  UI + hint, tg_tod pref preserved); freeroam reload restores pref.
  No Blood changes (29/29). Perf gate green (day counts unchanged);
  jsGzip 219,866 (134B headroom — bundle is now tight by design).

## Critic wave 1 (2026-12-31, frozen build 0b230a6)
Fresh critics played with real input (Chromium/SwiftShader, reports in
critics/wave1-expansion-{timetable,freeroam}.md, screenshots inspected):
- Timetable critic Overall 4/10 (visual 4, play 5, env 3, motion 3, UI 4;
  perf 2 as-observed-SwiftShader only, real-GPU unverified). Loop works
  (Oakham serve +2 stars/+5 pax real-input), zero page errors.
- Freeroam critic Overall 4/10 capped by a BLOCKER: Eastfield branch
  unreachable by driving — J-City→J-East gap 62 m < 84 m lock extent and
  only nearest junction actionable (8 locked refusals). Spur reverse/
  livery, job offer/accept, stamps, night readability all worked.
- Shared majors: pause menu overflows 800×500; timetable junction panels
  block view + banner names Eastfield while target is Oakham; missed stop
  silent; coach brake prompt sticks from 500 m; stopping marker unseen in
  cab; toast throttle swallows action confirmations; speed readout
  hidden/duplicated at small viewport; serve payoff framing poor.
Fix wave dispatched (J-City move + lock semantics + ranked majors).

## Wave-1 fix gate (build aed093f, lead-run)
- Eastfield BLOCKER fixed and proven by driving (lead + critic): J-City
  655→605 (gap 111.6 m), lock only while over node; throw succeeds first try.
- Pause fits 800×500 (buttons bottom 442 < 500, mouse click verified).
- Timetable banner names next unserved station; route panel hidden in
  timetable (minimap kept). Missed-stop toast fires once. Marker visible
  in cab but see wave-2 regression note below.
- Lead gate on final build: perf ALL 21 viewpoints OK (jsGzip 219,868),
  blood 29/29.

## Critic wave 2 (2026-12-31, frozen build aed093f)
Fresh critics, real input only (reports critics/wave2-{timetable,freeroam}.md):
- Timetable Overall 5/10 (was 4). V1–V4 wave-1 fixes verified by driving;
  marker V5 PARTIAL — depthTest:false disc draws over cab dash.
  Majors: marker occludes; brake guidance too late (measured decel
  ≈0.3 m/s² vs design 2.8 — stale-WASM vs code root cause under
  investigation); serve payoff text-only from cab/chase.
- Freeroam Overall 5/10 (was 4). BLOCKER closed (Eastfield entered,
  served/stamped/postcard/job on supplementary leg). Majors: branch
  routes cross empty grass plain; City Central close-range faceted
  terrain/slab towers. Minors: transient bogus distances ("6254 m"),
  branch limits advisory under assist, speedo occluded by panel in cab,
  clipped minimap labels, marker through loco roof.
Fix wave 2 dispatched (decel root cause, marker depth, serve framing,
cheap minors, city apron if perf allows). Wave 3 (final) after fixes.

## Wave-2 fix gate (lead-run on final build)
- Brake root cause: station_assist replaced driver brake with profile
  brake (≈0.30 m/s² at full lever). Floored at driver command in Blood +
  TS mirror (power help only under brake ≤0.35); new Blood test
  "assist never reduces the driver's brake" (30/30, lint 0). Driven:
  decel 3.11 m/s², stops ~19 m from 38 km/h. WASM is gitignored; CI
  rebuilds it (pages.yml) — staleness disproved by byte-identical rebuild.
- Marker depthTest restored (opacity .98, +1.35 m): cab screenshots show
  ground ellipse, no disc over dash/roof; occluded below nose sightline
  at long range/in-zone creep (honest limit).
- Serve chase reframed low on platform side under canopy: platform,
  doors side and passenger figure visible in served screenshot.
- Minors: toast/banner separated (measured rects), >1500 m shows no
  metres, rain toast, route panel top-right clear of speedo, served
  card "All aboard!". City Central asphalt apron added; full branch
  density remains impossible under perf budgets (documented waiver).
- Gates: blood 30/30 + lint 0; perf ALL OK (lead rerun); jsGzip 219,967
  (+99, 33B headroom — any wave-3 fix needs a compensating trim).

## Critic wave 3 — FINAL (2026-12-31, frozen build 34a3295, exact shipped build)
Fresh critics, real input only (critics/wave3-{timetable,freeroam}.md):
- Timetable Overall 6/10 (wave1 4 → wave2 5 → wave3 6). Brakes FIXED by
  driving: endpoint fits 2.82–2.99 m/s², ~21 m stop from 40 km/h; serve
  driven end-to-end (stars 0→2, pax 0→5, "All aboard!", chase shows
  platform+canopy). Toast/banner separation and 1500 m guard verified.
- Freeroam Overall 6/10 (4 → 5 → 6). Eastfield entry re-verified from the
  loop first-try; marker-on-roof FIXED (ground ellipse in chase);
  speedo-with-panel FIXED; pause fits 800×500 and mouse-resumes.
- NO BLOCKER open in either slice. Wave cap (3) reached; shipped build is
  the exact build wave 3 played (dist JS sha256 e24c05f6…86ae6).
- Remaining majors WAIVED (documented): branch routes are mostly empty
  grass and City Central arrival dressing is rough. Density is bounded by
  the weak-hardware perf contract (21-viewpoint budgets never raised);
  raising density would breach gates. Timetable majors also remaining at
  minor level: marker ring not readable from cab at ≥190 m (visible
  trackside/chase), passenger figures not discernible in served stills
  despite HUD counts, sun sprite behind station card, clipped minimap
  labels. Brake-coach cue timing UNVERIFIED this wave (train stopped at
  76 m before the cue window; brakes no longer need the early cue).
- UNVERIFIED overall: real-GPU frame rate/motion (SwiftShader 1–2 fps
  only; ladder tier-4 engagement proven), all audio, driven serves at
  Pier Head/Falls Halt/City Central full-traverse, J-Sea/J-Mtn throws by
  driving (panels DOM-verified), door/passenger animation quality.
- Gates on shipped build: blood 30/30 + lint 0; perf ALL 21 viewpoints
  OK (lead rerun); jsGzip 219,967 / 220,000.
