# Wave-1 expansion — freeroam critic (branches and switches)

build: HEAD 0b230a68f74af5467cde4b809988ea345922b976b940fc96405fdf1c11dbd16f (`feat(tod): freeroam day/golden/night lighting presets`), dist JS sha256 `c701c2a6782bd0fb33a9d7dccbe7b0b2e9637cd811563856ddbfef2e552f58e9` (verified on disk before play; served existing `dist/`, no rebuild)
round: wave-1 expansion (freeroam slice)
post-fix: no
fresh: yes

Method: system Chromium via playwright-core (`/usr/bin/chromium`, `--no-sandbox --enable-unsafe-swiftshader --disable-dev-shm-usage`), viewport 800x500. Real keyboard/mouse input only (ArrowUp/Down lever, ArrowLeft points, Enter doors, C camera, L lights, P pause, mouse clicks on shipped buttons). Starting positions via shipped URL params only (`?s=` numeric and `branch:`/`spur:` prefixes, `?cam=chase`, `?fps` readout). No `window.__trainGame` hooks or state injection. HUD/DOM + localStorage reads used for evidence only. Screenshots in `critics/shots-wave1-freeroam/` (inspected by the critic).

Important harness caveat: headless SwiftShader rendered at 1–3 fps (tier 4 auto-degrade), so game time ran at roughly 0.1–0.15x wall time (60 Hz sim with a 0.05 s frame clamp). Frame-rate numbers below are therefore UNVERIFIED for real GPUs (see Performance). All functional findings were made with real input despite the slow clock; long drives needed several attempts because assist-metered approaches crawl under dilation. Deep-link note discovered in play: `branch:`/`city:`/`seaside:`/`spur:` values are fractions 0–1 (`edgeLocAt` clamps), so `?s=spur:55` starts at the buffer end, not 55 m — my spur leg still tested reverse/livery correctly, with more room.

## Scores

- Visual fidelity: 6/10
- Playability & fun: 5/10
- Environment: 6/10
- Motion & animation: 5/10 (provisional — motion smoothness UNVERIFIED at 1–3 fps headless; poses/states judged from stills)
- Presentation & UI: 5/10
- Performance: 5/10 (provisional — real-GPU frame rate UNVERIFIED under SwiftShader; see log)

Overall is capped at 4 by the first-session blocker below (Eastfield branch unreachable by driving), per the brief's first-5-minutes rule.

## Defects

- [blocker][open] Eastfield branch can never be entered by driving: the J-City→J-East gap is ~61 m (master s 655 → 0.34·L, L≈2106 m from HUD distances), shorter than the 84 m switch-lock extent, and only the nearest junction ahead is actionable — so by the time the Eastfield junction panel appears the points are already locked. Repro: Free Roam, drive the main line through J-City toward Eastfield; when the panel shows "Eastfield junction" press ArrowLeft (or click "◀ Eastfield") repeatedly. Observed (8 attempts): "Points locked — the train is over the junction!" every time; train takes the Riverton arm. Expected: points settable in the 300 m panel window (e.g. lock only while physically over the node). Consequence: Eastfield station serve, Eastfield postcard and the whole branch/minimap content are unreachable in normal play (only via `?s=branch:` deep link). Evidence: `A03-panel-before.png`, `A04-panel-after.png`, journey log leg 1.
- [major][open] Pause card overflows an 800x500 viewport: the "Paused" heading and first key rows are cropped at the top and the "Keep driving"/"Restart ride" buttons sit below the fold. Repro: open pause at 800x500. Observed: card starts mid-keys; stamp book runs to the bottom edge; resume/restart buttons not visible (keyboard P/Esc still resumes, and DOM clicks work, but a mouse-only kid cannot see how to continue). Expected: pause card fits or scales at 500 px height. Evidence: `D04-pause-stamps.png`, `A09-pause-stamps.png`.
- [major][open] Toast confirmations are routinely swallowed by the shared 1.2 s game-time throttle or instantly overwritten. Observed instances: first locked-points refusal silent after the start toast (leg 1, run 1); REVERSE toggle confirmation lost behind the depot toast (leg 2); Digit3 livery change toast stayed "Livery changed — Violet!" (leg 2); serving Sunnybrook replaced the "★ +1 — passengers aboard" toast instantly with "Stamped Sunnybrook! (1/8)", and that big toast then covered the job text so the destination could not be read until it faded (leg 3/4). Expected: every driver action (points, reverse, livery, serve, job) shows its confirmation legibly at least briefly. Evidence: `D-served-cab.png`, journey log legs 1–4.
- [minor][open] Top HUD collisions at 800 px: logo truncated to "Little Conductor L…", "STATION AHEA" loses its final letter under the star chip, and long station names are clipped by the chips ("Sunnybroo…" in `B01-spur-arrival.png`/`B04-stopped-after-reverse.png`). Destination + metres remain readable in most shots.
- [minor][open] Centre-bottom stacking collisions: the route panel covers the speedometer (speed digits hidden whenever a junction panel is up, `A02-start.png`/`D01-default-start.png`); the junction banner covers the livery panel (`B05-livery-violet.png`); the job card covers the route panel title (`D02-jobcard.png`).
- [minor][open] Livery panel shows only 3 of 5 liveries at 500 px height (Sunset Orange and Racing Green hidden below the route panel/fold, `B01-spur-arrival.png`). The three visible swatches work well.
- [minor][open] Spur station-card readouts are meaningless: "6231 m to go" at standstill, changing to "2223 m" while reversing (`B01`/`B03`); banner reads "Junction ahead — Oakham set" while reversing out of the spur (`B03-reversing.png`). Harmless but confusing for a kid.
- [minor][open] Minimap labels are tiny and clipped at the panel edges (e.g. "City Ce…", "Pier H…" in `A02-start.png`/`D01-default-start.png`); branch/spur polylines, hollow freeroam station dots and the red train dot are present and readable.
- [minor][open] Chase camera crops the train nose at the frame edge (spur arrival `B01`: train mostly out of frame; after Accept `D03-chase-crates.png`: accepted cargo not discernible in frame). Accept itself is confirmed by HUD/log, but the "crates visible" payoff is hard to see from this framing.
- [minor][open] Cab-at-night readability UNVERIFIED: the night leg was driven in chase/trackside (camera state carried over), where readability is good and the headlight beam is clearly visible pooling on the track (`A13-night-chase.png`); cab-night was never captured.

UNVERIFIED (not scored as passes): real-GPU frame rate and motion smoothness (SwiftShader 1–3 fps); audio (horn/door/ding sounds — headless); J-Mtn/J-Sea diverge setting by driving (panels seen: "Mountain junction ◀ Falls Halt", "Seaside junction ◀ Pier Head" — setting them was not driven); Pier Head and Falls Halt serves; City/Waterfall/Pier Head/Falls Halt postcards; door/passenger animation quality (counts verified, figures not judged in stills); reverse *cap plateau* (observed reverse to 5 km/h, cap is 9 km/h — direction, gating and brake verified, plateau not reached under dilation); crates riding on the train (Accept verified, cargo visibility not).

## Journey log

Leg 1 — J-East diverge → Eastfield (Free Roam, `?s=0.315`, then `?s=0.285`, then `?s=0.269` with in-drive ArrowLeft handling):
- Title screen loads, Free Roam enables; start toast verbatim: "Free roam! Visit any station you like." HUD target "Riverton", e.g. "432 m to go" / "495 m to go" / "529 m to go" depending on start.
- Banner verbatim: "Junction ahead — Riverton set ◀ ▶ to change". Panel verbatim: title "Eastfield junction", buttons "◀ Eastfield" / "Riverton ▶" (selected amber outline moves correctly in stills).
- Run 1 (`?s=0.315`, ~52 m before J-East): ArrowLeft → no selection change; sampled toast still "Free roam! Visit any station you like." (locked refusal swallowed — see major defect). `divSel=false` after attempt.
- Run 3 (`?s=0.269`): panel first "City junction" ("◀ City Central" / "Eastfield ▶" — through arm labelled Eastfield, banner "Junction ahead — Eastfield set ◀ ▶ to change"), flips to Eastfield junction only ~61–65 m before the node. Eight ArrowLeft attempts, every one verbatim: "Points locked — the train is over the junction!" (`divSel=false` throughout). Train continued to Riverton. Eastfield never entered; no Eastfield serve, no Eastfield postcard (localStorage `tg_postcards` stayed null all session).
- Minimap sanity during leg 1: amber branch chord + hollow Eastfield dot present; red dot tracked along the main line (`A02-start.png` dot "125.5,62.7" → approach "143.8,25.6"); junction dot green-through. Labels clipped (minor defect above).
- Assist approach to Riverton worked as designed (lever -0.2 brake notch inside ~270 m, speed metered 44→21 km/h), but under 0.1x dilation the 540 s wall timeout expired 63 m out at 21 km/h; Enter then correctly refused: "Doors only open at a station!" (No overshoot observed with assist in any run; the in-zone green card state was reached later at night, see leg 5.)

Leg 2 — Spur reverse + brake-no-creep + livery (`?s=spur:55&cam=chase`, starts at buffer end due fraction clamp):
- Arrival HUD verbatim: "Sunnybrook", "6231 m to go", REVERSE button visible, livery panel visible with "Classic Teal 1" selected; buttons "Classic Teal1", "Violet2", "Crimson3", "Sunset Orange4", "Racing Green5". Route panel "Sunnybrook depot points" ("◀ Depot" / "Main line ▶").
- Mouse click REVERSE → button flips to "⇄FORWARD", active amber (toast confirmation swallowed behind "Depot! Pick a livery." — see major defect). Lever up (keyboard, 0.6): train reverses, sampled max 5 km/h (cap 9 km/h not exceeded; plateau not reached under dilation).
- Brake (lever to -0.4): speed 0; no-creep samples verbatim "0 -> 0" over ~9 s wall. `B03-reversing.png`, `B04-stopped-after-reverse.png`.
- Livery: mouse click Violet swatch → selected "Violet2", toast verbatim "Livery changed — Violet!", pause label "Livery: Violet". Digit3 → selected "Crimson3", localStorage `tg_livery="2"` persisted. Colour change verified visually in stills: teal (`B01`) → purple body bottom-right (`B05-livery-violet.png`) → red body (`B06-livery-crimson-key.png`).
- Zero console errors on this leg.

Leg 3 — Serve → job offer → Accept (default Sunnybrook start, stopped in zone):
- Start HUD: "Oakham", "527 m to go", doors button state "needed" (amber ring) while standing at Sunnybrook.
- Enter (doors) → stars 0→1, passengers 0→4; toasts verbatim "Stamped Sunnybrook! (1/8)" (serve detail toast overwritten — see major defect). Job card then visible verbatim: "crates for Oakham!" with "Accept" / "Not now" buttons (`D02-jobcard.png`).
- Mouse click Accept → card dismissed. Chase shot taken (`D03-chase-crates.png`); cargo itself not discernible in that framing (minor defect). Camera toast verbatim: "Chase view".

Leg 4 — Postcard + stamp book:
- Eastfield postcard NOT collected: branch unreachable by driving (blocker). No postcard toast observed on any driven leg; `tg_postcards` null throughout — consistent with no card anchors passed (Riverton/Sunnybrook have no cards).
- Stamp book verified via Sunnybrook serve instead: pause shows verbatim "✓ Sunnybrook / ○ Oakham / ○ City Central / ○ Riverton / ○ Hillcrest / ○ Eastfield / ○ Pier Head / ○ Falls Halt" (`D04-pause-stamps.png`); localStorage `tg_stamps="1"`. Eastfield stamp unobtainable without the branch deep link.

Leg 5 — Night preset drive + back to Day (within leg-1 run 3 session):
- Pause → click "🌙 Night": toast verbatim "Night driving — mind the dark!", selected state `false,false,true`.
- Short night drive (chase cam carried over): cab-equivalent HUD fully readable; at 18–20 km/h "Riverton 47 m to go" → "40 m to go"; press L → LIGHTS active. Chase stills (`A11-night-cab.png`, `A12-night-lights.png`) show train, track and trees legible in blue night; trackside still (`A13-night-chase.png`, toast "Trackside view") shows headlight beam pooling on the track/platform — night readability good outside the cab. Cab-night UNVERIFIED.
- Pause → click "☀ Day": toast verbatim "Daytime", selected back to `true,false,false`; localStorage `tg_tod="0"`. Back-to-day trackside still (`A15-back-day.png`) shows green-zone card "You are in the green zone — stop here!" with the train rolling through the zone at 19 km/h.
- Golden preset not driven (Day↔Night only); buttons present and Day/Night switching verified both ways.

Extra legs attempted (breadth, timeboxed): `?s=branch:200` and `?s=branch:120` both clamp to the branch end (fraction clamp), target "Hillcrest 390 m to go"; assist approach timed out 49 m out (dilation). Seaside/Mountain serves not reached. No console errors on any leg (all runs: `consoleErrors: [] count=0`).

Performance evidence (headless, UNVERIFIED for real GPUs): fps-HUD samples verbatim include "2 fps · tier 4 / 224 calls · 111k tris", "3 fps · tier 4 / 140 calls · 63k tris" (spur), "1 fps · tier 4 / 327 calls · 155k tris" (chase). Auto perf tiers engaged to tier 4 and inputs stayed responsive with zero page errors; the extreme slow-motion is the 0.05 s dt clamp under SwiftShader, not representative of GPU playback.

Kid/family judgement: the core loop is welcoming — big buttons, coach-style prompts ("Crossing ahead — sound the HORN!" seen verbatim), station assist that meters the stop, clear junction panels/banners, a satisfying serve→stamp→job reward chain, and night driving that stays readable. But a child following the minimap/banner toward Eastfield hits an invisible wall of "Points locked" with no way in, and small-window HUD overflow (pause buttons off-screen) undermines the otherwise friendly presentation. Fix the J-East lock window and the 500 px pause layout and this slice jumps materially.

Overall: 4/10
