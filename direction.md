# Direction — Train Game (working title: Little Conductor Line)

## Brief (operator, 2026-12-29)
Completely web-based (WASM) train conductor game from the driver's perspective,
built with Blood (https://github.com/anomalyco/blood, https://blood-lang.org/).
Kid audience (young children) but graphics as realistic as possible: sky, sun,
trees, towns, city skyline, tunnels (lights on), horn, stations with
pick-up/drop-off, level crossings with waiting traffic. Push often, PRs merged
by agent, hosted on GitHub Pages. Autonomous build (muse-mode), minimal human input.

## Operator choices (clarifying questions, 2026-12-29)
- Engine: **Blood core + Three.js** — Blood/WASM owns simulation; Three.js renders.
- Gameplay: **timetable missions + free roam**.
- Camera: **cab first + chase cam** (+ trackside).
- Autonomous execution approved; questions only for material blockers.

## Probe results
- Workspace: empty git repo (LICENSE only), remote git@github.com:anicoll/train-game.git.
- Blood 0.0.26 installed locally at `.blood-root/` (gitignored) via official
  installer `--root`; `blood --version` works. Skill read:
  `.blood-root/toolchains/v0.0.26/share/skill/SKILL.md` + `blood guide ffi/packages`.
- Blood WASM: `blood build <entry> --target wasm32-unknown-unknown --emit cdylib`,
  `@export` fns, caller-owned `mut [f32]` buffer ABI, `blood_alloc/blood_free`,
  needs `wasm-ld` (absent locally; CI installs `lld`). Pre-alpha: pin 0.0.26.
- Tools: node 26, cargo, gh present; no Blender/Godot. `gh` token invalid (401) —
  PRs via API may fail; pushes via SSH work unsandboxed. GitHub Pages enablement
  is operator-side; ship `actions/deploy-pages` workflow.
- Browser drive: to be probed at verify stage (headless Chromium via npx playwright
  if download allowed; else `vite preview` + screenshot tooling available).

## Mode
**Full mode attempted, small-mode delivery reality.** Full-mode gates (8 concept
sheets, 10 sourced models, 2–3 critic waves at 8/10, trailer) cannot honestly pass
in this session; ship a complete playable slice (title, core loop, ending/loop
restart, sound, bundled fonts, local loading) with critic passes recorded in
`playtest.md`, and name every gap below instead of claiming AAA gates.

## Waivers
- Waivers: concept-sheet quota, sourced-model quota (all modelling is procedural
  Three.js geometry with canvas textures — no external GLB assets), trailer/coverage
  video, staged milestone waves. Direction children (UX + art) ran in parallel with
  scaffolding instead of gating the spine, because the operator fixed stack+dimension.
- Blood WASM local build: `wasm-ld` unavailable locally → CI builds the module;
  the web host falls back to a TypeScript sim with the identical ABI/math until the
  WASM artifact is present in `public/sim.wasm`. Never faked: HUD/footer shows core.
- Build hash freeze + final critic wave: single written/browser critic pass on the
  shipped build (solo-equivalent), recorded in `playtest.md`.

## Recalibration (operator, 2026-12-29, after V3)
Near-photographic realism is explicitly NOT the target — the overhaul drifted
into it. Bar: clearly better quality than the pre-overhaul build, cohesive
kid-friendly stylised-realistic, no glaring low-quality tells. Concept sheets
are inspiration above target, not a pass gate. No more realism-chasing slices;
remaining work is player-visible polish only. The 8/10 photoreal ship gate is
waived by this recalibration (critic A scored 3/10 against the old bar; its
jank-only defects were triaged into polish/recalibration-fixes).

## Design decisions
- Route: one scenic loop (~2.4 km) — 4 stations, 1 tunnel, 2 level crossings,
  village + distant city skyline. Loop = no reversing/terminus complexity for kids.
- Verbs (UX brief): power, brake, horn, lights, doors. Touch levers primary,
  keyboard/gamepad mirrors. Separate brake/power levers, interlocks, no fail state.
- Art (art brief): "scale-model realism" — real proportions/colours, ACES, gradient
  sky + PMREM env, fog, tight shadow box, instancing, no post chain. Budget:
  <250 draw calls, pixelRatio ≤1.5 adaptive, sun+hemi+1 headlight spot only.
- Audio: fully synthesized WebAudio (horn, engine, clickety, bell, ding, rain).
- Blood core owns: `tg_step` physics step (tractive/brake/drag/grade), station
  scoring. Timetable/HUD/render stay in TS host for now (documented boundary).

## Expansion interrogation (operator, 2026-12-30)
Goal: stronger brakes, bigger freeroam world, left/right track switches, plus the
stacked features agreed in chat. Issues #14–#37 (epic #37) on branch
`feat/freeroam-expansion`. Rules: perf gates (#14) never raised to pass; logic to
Blood (#16) whenever headlessly testable; weak hardware is the target customer.

Decisions forced by measured probes (design-adversary, WASM vs TS mirror identical):
- Stopping from 30 m/s today: 147.9 m flat at brake*1.5 (drag does most work,
  3.6 m/s² at speed). Target service decel 2.8 (BRAKE_DECEL named in both sims):
  ~100 m stop, in-zone engage boundary ~70 m. Assist divisor moves with it.
- Switch prompts ≥150 m before a junction; lock inside the 1/120 substep at the
  node crossing. Keys: ArrowLeft/ArrowRight (unused today).
- Track shape A (edge/node graph, train state `(edge, s, dir)`) over shape B
  (loop + branch offsets): B breaks at the first rejoining branch. Migration in
  playable steps behind a `route.*` shim; stations/tunnel anchors become
  edge-local. Pre-existing bug to fix in step 1: `heightAtU` 11π term jumps
  2.0 m at the u seam (grade spike 0.348 at s≈0).
- Blood ABI: slots 0–11 frozen; `tg_version()==26` stays the compiler pin, add
  separate `tg_abi()`; new exports (`tg_assist`, `tg_stop`, gates) feature-detected
  with TS mirrors until parity tests exist. `wasm-ld` absent locally: CI builds
  WASM, local host falls back to mirrors (labelled in HUD).
- Blood Browser 0.1.12 (project-local, SHA-checked): CDP works (needs NO_PROXY
  for loopback in this sandbox); WebGL2 context exists, but the game's synchronous
  world build times out its script execution before the title HUD appears
  (probe screenshot blank). Chromium/SwiftShader stays the render+perf authority;
  Blood Browser drive needs chunked async init (also weak-hardware startup win).

Perf interrogation (run-proven @04af375, fps inconclusive under load ~16):
- Start viewpoint: 201,024 tris vs 203,800 budget (98.6%) — virtually no
  headroom for new geometry near start. Budgets never raise; features cut
  equal triangles elsewhere if needed.
- Synchronous build blocks first frame 13.1s (dominated by placements ×
  460-sample brute-force `nearestTrack`). Foundation fix before any growth:
  exact spatial grid + chunked async init with loading title.
- Scene totals 998 nodes / 851 meshes / 445 InstancedMeshes but ~337 calls —
  culling-dependent. 2× world needs culling discipline, not just density.
- Gate gaps: tier-0 only (`?perf=off`), ladder never exercised, fps printed
  not asserted, chase/trackside cams and tunnel viewpoints unmeasured,
  bundle 724kB raw/198kB gzip + 21MB dist unguarded. Proposed gates in #14.

## Run
`npm install && npm run dev` | Blood: `blood test` in `blood/` | Pages: push to main.
