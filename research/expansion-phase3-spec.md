# Phase 3 spec — bigger world branches and freeroam content (issues #28–#36)

Lead-owned design. Assumes Phase 2 graph (2a+2b) landed: Eastfield chord +
switches + spur + minimap. One branch per commit-sized unit, perf gate green
at each. Existing perf budgets never raise; new viewpoints measured×1.12.

## Geography decisions (from current world)

- Loop bounds ≈ x −404..405, z −258..256; terrain 1750² (±875). Skylines:
  NE (820,−740), NW (−780,−560) — currently distant backdrop boxes.
- City branch (NE): junction J-City on Oakham→Riverton main edge (u≈0.31,
  before J-East at 0.34? Order by travel: Oakham s569 → crossing… final
  mileposts from graph anchors), diverge outward NE to a terminus loop at
  ≈(620,−520) by the NE skyline, rejoining via loop-back (trailing merge,
  no second switch needed). 1 new station "City Central" at terminus curve.
  Elevated feel: height profile climbs to y≈+14 near terminus (viaduct
  piers where terrain falls away; keep piers instanced, ≤24).
- Seaside branch (W): junction on Hillcrest→Sunnybrook edge heading west to
  ≈(−680, 40) pier station + lighthouse at (−760, 120). Water plane strip
  west edge (one big plane, y=−2, shared material) + sand-coloured shore
  flattening in terrain fn near branch. Terminus loop-back rejoin optional:
  prefer rejoin at Sunnybrook-side node to avoid reverse-only terminus.
- Mountain branch (NW): junction on Sunnybrook→Oakham north edge heading NW
  to second tunnel through a new hill mound at ≈(−420,−420), lake viaduct,
  waterfall landmark (animated? static foam-textured fall + mist sprite,
  no shader cost). Rejoin toward Oakham node. Tunnel 2 reuses tunnel tube/
  portal builders with per-edge spans (graph TunnelSpan list, not one span).
- Branch height: per-edge heightAt(s) = smooth blend (cosine) between node
  heights + gentle sine (±2 m), clamped grade ≤0.04. Terrain corridor
  flattening near ANY edge via nearestTrack grid (already all-edges).
- Eastfield (Phase 2) gets Phase 3 dressing only if budget allows: fields/
  farm halt buildings near its station (jobs pickup point below).

## Perf method for every branch (weak hardware is the customer)

- Reuse systems: instanced trees/houses/lamps, merged viaduct piers,
  shared canvas textures. No new shadow-casting lights; sun shadow box
  stays 130 m snapped to train. Night lamps = emissive only.
- Per branch: 2 new perf viewpoints (approach + station), chase cam one of
  them. Triangle budget for the branch measured at its viewpoints; if the
  START viewpoint breaches (98.6% today), cut start-visible density
  (tufts near Sunnybrook) before adding branch density.
- Chunking: scenery GRID/cell from Phase 2b graph-aware chunking; verify
  total InstancedMesh count ≤500 gate or report breach with density cut.

## Features on branches

- Depot (from Phase 2 spur): shed building, buffer, livery UI point.
  Livery (#36): 4 preset colour pairs applied to shared train materials,
  localStorage `tg_livery`, no new geometry/draw calls. UI: pause-menu
  section + depot toast prompt when parked on spur.
- Jobs (#33): Blood job state machine (idle→loaded→delivered) with pickup
  anchors (farm halt on Eastfield branch, depot spur) and delivery stations
  (any station). Host renders 1 crate stack mesh on a wagon/flatbed —
  simplest: crates appear on loco rear platform? Prefer: attach one crate
  mesh to last carriage roof rack slot (hidden unless job loaded).
  Reward: toast + passengers/stars reuse. Timetable mode: jobs inert.
- Postcards/stamps (#34): 1 postcard per branch landmark (city terminus,
  pier, waterfall, Eastfield, tunnel2 exit viewpoint): small billboard
  mesh + proximity collect (distAlongPath <25 m while moving or stopped),
  HUD toast + collection count; stamp book = visited station anchors set
  in localStorage `tg_stamps`, pause-menu list. Photo spots: same triggers
  show "📸 Photo spot!" toast (no camera mode change).
- Time-of-day (#35, freeroam only): HUD segmented control Day/Golden/Night
  in pause menu (freeroam). Lerp sun colour/intensity/position, hemi, fog
  density/colour, sky/rain uniforms; night: station lamp emissives +
  city window emissiveIntensity up, headlight suggestion toast in tunnel.
  All lerps of existing uniforms/materials — zero new lights. Timetable
  locks Day. Perf viewpoint: night pass at start must stay in budget.

## Build order inside Phase 3

1. Scaling/gate prep (#28): all-edges chunking verified, branch viewpoints
   wired into perf script (report-only first), terrain corridor for future
   branch bounding boxes (no geometry yet).
2. City branch (#29) — biggest payoff, skyline already built.
3. Seaside branch (#30) — water/shore + lighthouse + beach passengers
   (passenger figure variants: bucket/spade props, shared body system).
4. Mountain branch (#31) — tunnel 2 + viaduct + waterfall.
5. Depot dressing + livery (#32 completion, #36).
6. Jobs (#33), postcards/stamps (#34), time-of-day (#35) — systems on the
   finished map, each Blood-tested where rules live (job machine, stamp
   persistence is host localStorage).

## Verification per branch/unit

- Blood tests for job machine transitions; build; perf gate incl. new
  viewpoints (enforced, counts quoted with load average).
- Browser drive each branch end-to-end (switch→branch→station→doors→
  rejoin) in cab + chase; screenshots at station/landmark/tunnel inspected.
- Lead re-runs perf gate and drives first branch before later branches
  start (sequence, don't parallelise geometry on shared scenery).
