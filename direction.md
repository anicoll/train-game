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

## Run
`npm install && npm run dev` | Blood: `blood test` in `blood/` | Pages: push to main.
