# Spike: Blood-only browser build for the train game

**Recommendation: keep the hybrid (current Three.js + Blood-core game); abandon
Blood-only for this game.** A Blood-only driver's view is demonstrably possible
today via `pkg/ui/web` + WASM, and this spike runs it — but what it can present
is a flat, stroke-drawn 2D cab view with no audio playback and no asset
pipeline, versus the shipped 3D Three.js world. Blood-only would be a
different, much lesser game, not a port. Details and evidence below.

Branch: `spike/blood-only`. Everything lives in `spike/blood-only/`.
Toolchain pin: Blood **0.0.26** (`toolchain: "0.0.26"` in `package.blood`).

## What works (verified, see Evidence)

- A Blood program compiled to freestanding WASM (`wasm32-unknown-unknown`,
  `--emit cdylib`, zero imports) drives the stock `pkg/ui/web` browser host
  (vendored JS, unmodified) in Chromium. Status line in-browser reads
  `Blood / Wasm / Canvas 2D`; frame counter advances (`167 · moving`).
- Driver's view: animated perspective track (rails, sleepers scrolling with
  position, ballast/sky/ground bands, headlight beam, cab frame, horn ring,
  station silhouette near stations, tunnel darkening in the tunnel zone),
  big speed readout, status/station lines with passenger counts.
- Controls, all exercised by synthetic CDP input in headless Chromium:
  - Keyboard `W`/`S` lever up/down (also `↑`/`↓` bindings declared Blood-side;
    see arrow caveat below), `H` horn, `L` lights toggle, `D` doors.
  - Pointer/touch: the five buttons are real DOM buttons mirrored by the host
    accessibility layer; tapping "Lever −" moved the lever 8 → 7.
  - Doors serve only when stopped at a station (unit-tested, and refused
    while moving in-browser): waiting passengers board, `served` total grows,
    doors interlock shut when the lever moves. Physics (`blood/main.blood`
    constants: 1.15 tractive, 30 m/s headroom, 0.0035v²+0.015v drag, brake
    1.5, doors/brake cut power) is reused verbatim.
- `blood test` (7/7), `blood check`, `blood lint` (exit 0, one advice) pass
  for the package. Screenshot: `shot-browser.png` (13 km/h, Lever +8, horn
  ring visible, station "Alpha in 142 m").

## Exact build / run commands

```sh
# Toolchain (already present here at .blood-root; otherwise install 0.0.26):
export PATH="<repo>/../.blood-root/bin:$PATH"   # or curl -fsSL https://blood-lang.org/install.sh | sh --root .blood-root
blood --version    # blood 0.0.26 (#9278c48e, store vintage #33f2e756)

cd spike/blood-only
blood test && blood check && blood lint

# WASM build (needs clang 16+ and wasm-ld; see Errors):
BLOOD_WASM_LD=/path/to/wasm-ld \
blood build bloodtrain.main --target wasm32-unknown-unknown --emit cdylib -o surface.wasm
# → ok: built bloodtrain -> surface.wasm   (833,083 bytes; 302,180 gzipped)

# Serve (any static server; page must be http(s), WASM needs a real origin here):
python3 -m http.server 8000    # then open http://127.0.0.1:8000/

# Headless probe (system chromium via CDP; writes shot-browser.png):
node probe.mjs
```

`surface.wasm` is committed as-built so the spike can be served without the
toolchain. Rebuilding overwrites it.

## Minimal code anatomy

| File | Lines | Role |
|---|---|---|
| `main.blood` | 640 | Sim (physics/stations/doors/horn), `ui.App` draw/on, canvas painter, WASM `@export` glue, 7 tests |
| `index.html` | 25 | Host page: `#surface/#access/#back/#labels` DOM the stock host requires |
| `js/` (vendored @v0.0.26) | 3,620 | Stock `pkg/ui/web/js` host: `host.js` 1280, `render.js` 1548, `window.js` 317, `abi.js` 262, `editor.js` 185, `trap.js` 28 — **unmodified** |
| `package.blood` + `package.lock` | 11 + lock | `bloodtrain`, caps `[]`, deps `ui.web` + `ui` (FFI grant) |
| `probe.mjs` | 143 | CDP driver/verifier (adapted from `/tmp/train-probe/probe.mjs`) |

No TypeScript, no Three.js, no custom JS logic: `index.html` only loads
`js/host.js`, which auto-starts when `#surface` exists. State lives in Blood
behind a `std.hot` box handle; the 16 `@export`s (`open_surface`,
`step_surface`, `edit_surface`, `read_surface_*`, `close_surface`) are the
ABI v2 contract `window.js` calls. Physics advances in `step_surface` from
the host timestamp delta (clamped 0.1 s), independent of app messages.

## Frame / input / audio story (what `pkg/ui/web` allows)

- **Frames:** host steps Blood when `wakeup` says so — `Now` → `requestAnimationFrame`,
  `At {deadline}` → `setTimeout`, `Idle` → sleep. Two keep-alives used here:
  a canvas stroke with `Drift.Spin` (Paint-frame motion, as in upstream
  `ui.smoke`) and a `Cmds.after(16ms, Tick)` loop armed on the first app
  message and re-armed per Tick. Note: headless Chromium flips
  `visibilityState` to `hidden` after ~5 s and pauses RAF (observed: counter
  froze at 324 with no input), so the probe steps the app with synthetic keys.
  Real visible browsers run the loop continuously (counter ≈170–350 frames in
  the visible window).
- **Keyboard:** the web host forwards only single-character keys and Escape as
  `EV_KEY` (codepoint). `W/S/H/L/D` therefore work anywhere the surface owns
  focus. **Arrow keys are not forwarded** as lever input (they are native DOM
  focus navigation; `Enter` is forwarded as key 13 but did not activate the
  focused button in the probe — lever stayed 7). Blood-side `KeyIn.Up/Down`
  bindings exist in the engine for native shells but are unreachable via the
  current web host. Arrows+Enter as the primary driving scheme does **not**
  work today; char keys + pointer do.
- **Pointer/touch:** `pointerdown/move/up` → engine hit-testing for canvas
  clicks, plus HTML buttons for controls (click verified). Touch arrives via
  the same Pointer Events path in principle; not tested on a device. There is
  no drag/scrub gesture used here (lever is buttons/keys only).
- **Audio:** there is **no audio plane** in the ui.web ABI/host (12 planes:
  quads/tris/icons/runs/glyphs/strokes/images/clips/text/controls/names/
  surfaces). `pkg/audio` can synthesize WAV/PCM in pure Blood offline, but
  playback on web would need custom JS WebAudio glue outside the stock host.
  The horn here is visual only (ring + counter).

## Performance notes

- Artifacts: `surface.wasm` 833 KB raw / 302 KB gzip; vendored host JS 155 KB
  raw (~3,620 lines). Compare shipped game: `dist/` 24 MB including assets,
  main JS bundle 684 KB (Three.js) + Blood sim WASM.
- Runtime: host stats `6 shapes · 10 labels · 5 HTML controls` per frame;
  scene uses ~70 strokes of the 256-stroke canvas cap (fills are stroke
  bands — see gap below). No perf problems observed at this scope; also no
  profiling done beyond the frame counter.

## Gap list vs the shipped Three.js + Blood-core game

- **Graphics ceiling (decisive):** `pkg/ui` is a 2D retained UI + canvas
  (quads, strokes, tris, text, images) — there is no 3D scene graph. Worse,
  the Canvas 2D fallback in `render.js` **does not draw the TriInst plane at
  all** (verified: filled `tri_solid` scene was invisible; only strokes drew).
  This spike therefore paints sky/ground/track as horizontal stroke bands.
  The WebGPU path exists but headless Chromium fell back to Canvas 2D.
  Nothing here approaches the shipped PBR materials, modelled train/track/
  scenery, tunnels with rings, chase cam, etc.
- **Asset pipeline:** none exercised. `pkg/image` decodes images and ui has an
  image plane, but there is no GLTF/texture/model workflow comparable to the
  shipped scanned assets; fonts fall back to host `system-ui` in the web
  renderer (shipped game bundles Nunito).
- **Audio:** silent (above). Shipped game has synthesized engine/horn audio.
- **Mobile/touch:** buttons are tappable and Pointer Events unify mouse/touch,
  but layout is a fixed 760×300 canvas + button row, lever has no drag
  gesture, and nothing was tested on a real touch device.
- **Build/CI friction:** `wasm-ld` must be installed or `BLOOD_WASM_LD` set
  (on this machine it only existed under `/tmp/lld-root` with
  `LD_LIBRARY_PATH`); clang 23.1.5 draws a loop-vectorization miscompile
  warning. There is **no example app glue in the Blood repo** — the 16-export
  WASM ABI layer had to be hand-written from `window.js` + `surface.blood`,
  and `std.hot` closure rules force `try_box_take`/`try_box_put` (see Errors).
  Vendored host JS must be re-synced whenever the ABI moves.
- **Input completeness:** no analog lever (keys are notches; no held-key
  repeat handling beyond host `e.repeat` suppression), arrows/Enter gap above.

## Errors hit (exact)

- `git checkout -b spike/blood-only` in the sandbox worktree:
  `cannot lock ref 'HEAD': Unable to create ... Read-only file system` —
  resolved by running git with escalated sandbox permission (branch then
  existed at HEAD; checked out normally).
- `blood pkg add ui.web` first refusal: `transitive dependency 'ui' (via
  ui.web -> ui) requires allow_ffi: true … allow_callbacks:
  ["blood_ui_live_relayout_cb"]` → added the printed `Grant`, re-ran: added.
  (Adding `ui` directly instead needs the grant removed in favour of
  `Dep { allow_ffi: true, allow_callbacks: [...] }`.)
- `blood test`: `` `var` is `let`: write `let dt = ..` `` → fixed.
- Storing a capturing closure in `let f = …` refused:
  `unsupported closure: a closure or function can be stored or returned only
  as a fn(T) -> R, and only if it captures nothing` → inlined into the call.
- Inline closures mutating captured slices refused:
  `a block that changes the caller's locals is blocked from expanding by the
  callee's callback escape ceiling (from { ... })` for every
  `try_with_box_mut` export → rewrote all glue exports with
  `std.hot.try_box_take` / `try_box_put`.
- `no method .to_f32 on f32` (redundant cast) → removed.
- WASM link: `could not start wasm-ld … hint: Install lld … or set
  BLOOD_WASM_LD=/path/to/wasm-ld`; then
  `error while loading shared libraries: liblldELF.so.23.1` → used
  `/tmp/lld-root/usr/bin/wasm-ld` with `LD_LIBRARY_PATH=/tmp/lld-root/usr/lib`.
- Browser: Canvas 2D rendering made all `tri_solid` fills invisible
  (see Graphics ceiling) → scene repainted with stroke bands.
- Headless: `visibilityState` → `hidden` at ~5 s froze RAF/counter
  (324 · moving, unchanged for 15 s) → probe drives steps via synthetic keys.
- Probe: ArrowDown left focus on the clicked button; Enter did not change
  the lever (stayed 7). One `404` resource in the log (favicon).

## Sources actually opened

Toolchain skill `share/skill/SKILL.md` @0.0.26; `blood guide ui`,
`blood guide packages`, `blood guide ffi`; `pkg/ui/web/README.md`,
`pkg/ui/web/surface.blood`, `pkg/ui/web/js/{host,window,render,abi}.js`
(dev and v0.0.26 — same ABI v2); `pkg/ui/examples/smoke.blood`;
`pkg/ui/canvas.blood`, `view.blood`, `step.blood` (cached 0.0.26 pkgs);
`bench/wasm/{README.md,run.mjs,blood/package.blood,blood/bench.blood}`;
`pkg/audio/README.md`; `blood/main.blood` (physics constants);
`/tmp/train-probe/probe.mjs` (CDP pattern).

## Evidence (this run)

```
blood test  → ok listed=0 picked=7 executed=7 passed=7 failed=0 refused=0
blood check → ok: check
blood lint  → advice only (large_copy_struct Train 80B > 64B), exit 0
blood build … --emit cdylib → ok: built bloodtrain -> surface.wasm (833,083 B)
WASM imports: []  exports: memory, blood_alloc, blood_free, __wasm_call_ctors,
  open/close/step/edit_surface, read_surface_{quads,tris,icons,runs,glyphs,
  strokes,images,clips,text,controls,names,surfaces}
probe.mjs (headless Chromium, Canvas 2D):
  status "Blood / Wasm / Canvas 2D", counter "167 · moving", errorEl ""
  W×8 → "Lever + (8) [W]"; click "Lever −" → lever 7; H → "Horn x31";
  L → "Lights off [L]"; D while moving → Doors unchanged (refused);
  ArrowDown/Enter → no lever change. Screenshot: shot-browser.png (13 km/h).
```

Not verified: WebGPU rendering path (headless fell back to Canvas 2D), real
touch devices, audio (none exists), doors-serve in-browser end-to-end
(unit-tested in Blood; in-browser drive is masked by the headless RAF freeze),
perf beyond frame counts.
