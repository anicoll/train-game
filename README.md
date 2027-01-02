# Little Conductor Line

A train-driver game for kids, played from the cab — realistic-looking 3D world,
guided timetable rides and free roam. Simulation core written in
[Blood](https://blood-lang.org/) and compiled to WebAssembly; the 3D world is
rendered with Three.js in the browser. Hosted on GitHub Pages.

## Play

Open the GitHub Pages site (or run locally below) and press **Timetable Ride**.

| Control | Keys | Touch / mouse |
| --- | --- | --- |
| Power | ↑ (tap for a notch) | Drag the POWER lever up |
| Brake | ↓ | Drag the BRAKE lever down |
| Horn | Hold Space | Hold HORN |
| Lights | L | Tap LIGHTS |
| Doors | Enter or D | Tap DOORS (only when stopped at a station) |
| Camera | C | ▣ button (cab → chase → trackside) |
| Rain | W | ☂ button |
| Sound | M | ♪ button |
| Pause / help | P or Esc | ❚❚ button |
| Back to last station | R | Pause menu |

Drive station to station on a scenic loop: stop in the green zone, open the
doors for passengers, sound the horn at level crossings (the waiting cars wave
back), and switch the lights on in the tunnel. Gentle stops and using the horn
and lights earn extra stars. There is no way to crash or derail.

## Run locally

```sh
npm ci
npm run dev        # http://localhost:5173
npm run build      # production build into dist/
```

Without a built `sim.wasm` the game falls back to a TypeScript mirror of the
same physics (the HUD badge in the top-left tells you which core is running).

## ThreeBlood experiment

`threeblood/` contains an experimental Blood-language app that renders the
same main line with [ThreeBlood](https://github.com/ThreeNativeHQ/threeblood)
(ahead-of-time Blood/Wasm implementation of the Three.js r188 API, WebGPU in
the browser) instead of three.js. The shipping game above is unchanged.

```sh
npm run dev:threeblood   # needs clang 23.1.x + wasm-ld (LLD 23.1.7); see threeblood/README.md
```

It auto-drives the loop with cycling cab/chase/trackside/orbit cameras.
Frame-cost A/B probe: `npm run perf:threeblood` after both builds
(`threeblood/README.md` has the details and the parity gaps).

## Blood simulation core

The physics and station-scoring rules live in `blood/main.blood` (pinned to
Blood **0.0.26**, pre-alpha). The TypeScript host calls it over WASM:

- buffer layout `f32[12]`: inputs `dt, power, brake, s, v, grade, doors, trackLen`,
  outputs `s, v, accel, version`
- exports `tg_step`, `tg_stars`, `tg_version` plus `blood_alloc`/`blood_free`

```sh
# install Blood 0.0.26 (see https://blood-lang.org/)
curl -fsSL https://blood-lang.org/install.sh | sh
export PATH="$HOME/.blood/bin:$PATH"
cd blood
blood test && blood check && blood lint
# WASM module (needs clang 16+ and wasm-ld; BLOOD_WASM_LD overrides the linker path)
blood build trainsim.main --target wasm32-unknown-unknown --emit cdylib -o ../public/sim.wasm
```

GitHub Actions (`pages.yml`) runs the Blood gates, builds `public/sim.wasm`,
then builds and deploys the site to GitHub Pages on every push to `main`.
Requires Pages to be enabled for the repository (Settings → Pages → Source:
GitHub Actions).

## Layout

- `blood/` — Blood/WASM simulation core (`physics`, `station_stars`) + tests
- `src/track.ts` — loop route, stations, tunnel and crossing locations
- `src/sim.ts` — WASM loader with TypeScript fallback (identical math)
- `src/world.ts` — terrain, sky, track, stations with passengers, tunnel
- `src/scenery.ts` — trees, town, city skyline, crossings with traffic, rain
- `src/train.ts` — locomotive + carriages, cab interior, levers, headlight
- `src/hud.ts`, `src/style.css` — kid-friendly touch HUD and menus
- `src/audio.ts` — fully synthesized WebAudio (horn, engine, bell, rain…)
- `direction.md` / `playtest.md` — design record and browser verification log
