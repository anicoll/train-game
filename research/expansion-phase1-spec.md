# Phase 1 spec — Blood logic + stronger brakes (issues #14, #16–#21, #27 partially)

Lead-owned design for the Phase 1 implementer. Foundation unit (grid, async
init, perf gate, Blood Browser harness) lands first and must not be redone.

## Measured basis

- Stop from 30 m/s: 147.9 m flat at brake×1.5 (drag = 3.6 m/s² at speed does
  most of it). Target `BRAKE_DECEL = 2.8`: ~100 m stop, engage boundary ~70 m.
- Stale assist divisor (1.5 after physics change) stops 4–14 m short: the
  divisor moves with the constant, in the same commit.
- Coach brake-now threshold (main.ts, 245 m @30 m/s) proven conservative for
  both coeffs: keep unchanged.

## Blood changes (blood/main.blood, package.blood ffi.symbols)

1. Named constant for service decel 2.8; `physics()` uses it. Slots 0–11 frozen.
2. `stopping_distance(v, grade, brake_level) -> f64`: semi-implicit integration
   (same drag/grade/brake terms as physics, dt=0.05, ≤8000 steps, cap 4000 m)
   returning metres to v≤0. New export `tg_stop(buf)`: in [v, grade, brake],
   out[0]=distance; length-check `buf.len()` first.
3. `station_assist(...)` moved verbatim from src/sim.ts; divisor = BRAKE_DECEL.
   New export `tg_assist(buf)`: in [brake, power, v, signedDist, grade],
   out [brake, power]; length-checked.
4. `harsh_band(peak_brake_decel) -> i32`: 0 gentle (<1.4), 1 firm (<2.2),
   2 harsh (≥2.2). Export `tg_harsh(peak: f32) -> i32` (no buffer, like tg_stars).
5. `emergency_release(v, brake_cmd, power_cmd, latched) -> bool`: true iff latched && v≤0.05
   && brake_cmd≤0.02 && power_cmd≤0.02 (both levers neutral — held power must not
   auto-release at standstill). Export `tg_emerg(...) -> i32` 1/0.
6. `tg_abi() -> i32 = 3` (ABI 2's `tg_emerg` lacked `power_cmd`; no ABI-2 WASM shipped).
   `tg_version()` stays 26 (compiler pin, do not conflate).
   Add tg_abi, tg_stop, tg_assist, tg_harsh, tg_emerg to ffi.symbols.
7. Blood tests added per function; assist test simulates assist+physics loop
   from 300 m @30 m/s and asserts landing inside ±34 m (target ≤5 m error).

## TS host changes (src/sim.ts, src/main.ts, src/hud.ts, src/train.ts, src/audio.ts only if needed)

- `BRAKE_DECEL = 2.8` exported from sim.ts; TS mirrors identical formulas.
- WASM use gate: old public/sim.wasm has tg_step(1.5) but no tg_abi. Use tg_step
  only when `tg_abi≥2`; else TS mirror (HUD label must say TS mirror predates
  ABI 2, not claim WASM). New Blood paths feature-detect per export.
- `BloodSim.assist()`, `.stoppingDistance()`, `.harshBand()`, `.emergencyRelease()`
  wrappers with mirror fallback. main.ts call site swaps stationAssist→blood.assist.
- Emergency: latch state in main.ts; while latched, effective brake input = 1.5
  (→4.2 m/s² through the same physics), power=0; latch clears only via Blood
  release rule (stopped + both levers neutral), then toast. HUD red STOP button +
  Shift key; active state shown. resetRide clears latch.
- Harshness: main.ts tracks peak effective brake decel per leg (reset in
  advanceTarget/resetRide, update in stepGame). serveAt gentle =
  approachSpeed<9 && harshBand(peak)==0. Band 2 at serve → toast. Live cab
  shake in train.ts scaled by current brake decel overage (decaying, tiny).
- Stopping marker: one Ring mesh in main.ts scene (2 tris-heavy? keep ≤128 tris,
  1 draw call), positioned each frame at s + stoppingDistance(v, grade, 1.0)
  (full-brake stop point), flat, y≈track+0.18, hidden when v<1 or not playing.
  Colour: green when predicted stop lands in target zone, else amber.
  No per-frame allocations (reuse vectors/material).
- Coast/hill-hold (#21): no behaviour change expected (v clamps ≥0 already
  holds on grade); Blood tests pin coast deceleration and standstill hold.
  HUD centre notch: leave unless trivially clearer.

## Verification (Phase 1 owner + lead)

- `blood test` all pass incl. new; `npm run build`; TS mirror vs Blood
  stopping-distance parity probe (node, /tmp) within 5%.
- Browser drive (Chromium; Blood Browser if foundation harness passes):
  full-speed approach stops in zone; marker tracks predicted stop; slam stop
  loses gentle star + toast; emergency latch stops fast, power dead until
  stopped+released, then drives away. Screenshots inspected.
- `npm run perf:check`: budgets unchanged; marker hidden at standstill
  viewpoints so counts should be identical; any breach trimmed in this diff.
- Report load average with any timing; counts are the gate evidence.

## Out of scope for Phase 1

Track graph/switches (#22–#27 graph parts), branch limits data (#27 signs
come with edges), depot reverse (signed-v physics arrives with graph step 2),
any world geometry changes.

