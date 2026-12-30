# Phase 2 spec — track graph, switches, minimap (issues #22–#27)

Lead-owned design for the Phase 2 implementer. Builds on Phase 1 (Blood ABI 3,
BRAKE_DECEL 2.8). Zero visual change in step A; steps B–D are player-visible.

## Topology decision

- East chord branch (first real switch): junction J-East on the main loop at
  u≈0.34 (s≈717, pos ≈(288,−185), between Oakham s569 and crossing2 s843)
  diverges inside the loop to a new station **Eastfield**, rejoining the main
  loop at u≈0.60 (s≈1264, pos ≈(223,236), between Riverton s1096 and tunnel
  start s1338). Through = main line via Riverton; diverge = branch via
  Eastfield (shortcut). Both arms reach stations: no dead ends, no fail state.
- Depot spur (step C): dead-end edge off Sunnybrook node, ~120 m westward,
  buffer stop at the end. Reverse driving only on spur edges.
- Phase 3 branches (city NE toward skyline (820,−740), seaside, mountain)
  are later edges/nodes on this graph; out of scope here.

## Data model (src/track.ts, Shape A from interrogation)

```ts
type NodeId = number; type EdgeId = number; type SwitchId = number;
interface Anchor { edge: EdgeId; s: number }
interface TrainLoc { edge: EdgeId; s: number; dir: 1 | -1 } // s canonical a→b
interface StationDef { name; color; at: Anchor; side: 1 | -1 }
interface TunnelSpan { edge: EdgeId; s0: number; s1: number }
interface TrackEdge { id; a: NodeId; b: NodeId; curve: CatmullRomCurve3;
  length; kind: "main"|"branch"|"spur"; speedLimit: number;
  heightAt(s): number; samples: {x,y,s}[] }
interface SwitchDef { id; node: NodeId; through: EndRef; diverge: EndRef;
  selected: "through"|"diverge" }
```

Plus (alloc-free, reused buffers): `posAt(loc,out)`, `tanAtCanon(loc,out)`
(a→b; facing = dir×canon), `sideAt(loc,out)`, `gradeAt(loc)` (analytic),
`inTunnel(loc)`, `locAhead(loc,dist)`, `locBehind(loc,dist)`,
`distAlongPath(from,anchor,optimistic)`, `signedDistTo(from,anchor)`,
`nextJunction(loc)`, `tryThrowSwitch(id)` (false when locked),
`setTrainExtent(len)` for lock checks, `nearestTrack` over ALL edges' samples
in the existing exact grid (generalise buckets to carry loc info).

## Migration steps (each playable, perf gate green at each step)

A. Graphify the loop: split the existing closed curve into interval edges at
   station nodes + junction placeholder nodes at J-East/rejoin mileposts.
   Geometry bit-identical. Runtime callers migrate to TrainLoc (train.pose via
   locBehind per vehicle offset, cameras via locAhead/locBehind, world/scenery
   update via loc). `route.*` scalar facade kept as shim for build-time
   callers (world track ribbons, scenery scatter). Fix heightAtU seam:
   replace non-periodic terms so height is continuous at u=0/1 (2π·integer
   frequencies); verify placements unchanged except near seam (grade spike
   0.348 → normal band) and re-run perf gate (counts must not move except
   seam-area scatter).
B. Eastfield chord: branch edge curve (new control points inside the
   loop, CatmullRom through J-East point → Eastfield → rejoin point, tuned so
   grade stays in ±0.04 band and it clears village scatter — scatter exclusion
   uses nearestTrack over all edges, so placement adapts automatically).
   Track ribbons/sleepers built per edge. Eastfield station platform/sign via
   existing station builders on the branch anchor. Points blades + lamp at
   J-East. Switch state in graph; throw rules below. Minimap skeleton.
C. Depot spur + signed-v reverse (physics bridge, below).
D. Junction-ahead warning + route preview, auto/manual routing modes,
   branch speed-limit signs + overspeed chime, minimap polish.

## Switch rules (Blood-decided where pure, host-applied)

- Prompt ≥150 m before junction (30 m/s engage boundary is 70 m even at
  brake 3.0; 150 m = 5 s). HUD shows two route buttons named by destination
  ("Main line · Riverton" / "Eastfield branch"); ArrowLeft = diverge,
  ArrowRight = through.
- Throw allowed only before the junction zone; lock engages inside the
  1/120 substep loop at node crossing (train extent 84 m across node =
  locked). Late/illegal throw requests are ignored with a toast, never derail.
- Once crossed, branch is committed; destination (nearest station ahead on
  the taken path) fixes at crossing time, not per-frame argmin.
- Timetable mode: auto-set through at J-East (Riverton itinerary), manual
  buttons disabled with explanatory toast. Freeroam: manual only.
  Eastfield is a freeroam station; timetable win condition unchanged (4).
- Pure decision logic (canThrow, lockAtNode, autoRoute choice) in Blood with
  tests; graph topology itself stays host data (Three curves).

## Physics bridge (Blood ABI 4, append-only)

- Slots: freeze 0–11, Phase 1 used no new tg_step slots. Append 12=reverse01,
  13=speedLimit (0 ⇒ legacy 30). Grow alloc 48→56 B and length arg together;
  length-check before indexing. `tg_abi()` returns 4; host requires abi≥4 for
  graph/reverse paths, abi≥2 (Phase 1) still drives the main loop; else mirror.
  TS mirror implements identical signed behaviour.
- Signed canonical velocity u per edge (host state now TrainLoc + u; screen
  speed = |u|). Facing dir separate. Invariants, all Blood-tested:
  - dir=+1, reverse off: identical to today (u≥0 clamp, no rollback).
  - reverse on (spur only, Blood gate `reverse_allowed(edgeKind, vf)`):
    facing speed may go to −2.5 m/s max; brake stops to 0 without creep;
    heading demand is lever-up = reverse power while reverseMode.
  - reverseMode toggles only at standstill (vf==0), spur edges only.
  - per-edge speedLimit replaces hardcoded 30 headroom.
- Host substep: clamp ds to remaining-on-edge; on node arrival transfer to
  the selected exit edge inside the same 1/120 loop (≤0.25 m/substep at
  30 m/s); fire passed-anchor events for target advance (replaces err>55).
- Grade sign: physics receives canonical grade × canonical motion sign from
  host per substep (existing gradeAt is canonical a→b).

## Minimap (#24)

- Static SVG paths per edge, projected from edge samples (XZ → viewBox),
  prerendered once at build (no per-frame path work). Train dot = circle
  whose cx/cy update from loc (throttled to ~10 Hz). Station dots + labels,
  junction marker showing selected exit (arrow/dot colour). Touch-size ≥32px
  tall panel, collapsible? Keep always-visible small in freeroam+timetable.

## Junction warning (#25) and speed limits (#27)

- Once per approach at 150–200 m: beep + banner "Junction ahead — Eastfield
  branch set" (destination from selected exit's next station, graph-derived).
  Cab lamp mesh at junction mirrors selected state (emissive swap, no new light).
- Signs: 1 post per branch entry showing limit (canvas texture, shared).
  Limits: main 30, branch 18, spur 2.5 (reverse cap is physics, sign static).
  Overspeed (>limit+1): HUD hint + soft chime, no penalty.

## Verification (Phase 2 owner + lead)

- blood test: switch lock/throw truth table, reverse gate + signed-v cases,
  speed-limit headroom cases, auto-route choice. Failing-then-passing case
  for the wrap-teleport bug (same input, two trackLens) now resolved by edge.
- Per step: build + perf:check counts (step A identical counts to foundation
  except seam scatter deltas explained; steps B–D new viewpoints for branch
  + junction, budgets = measured×1.12 for NEW viewpoints only, existing
  budgets untouched — start viewpoint tris headroom is 1.4%, so branch
  geometry must not add tris visible from start, or cuts land elsewhere).
- Browser drive both cams: set branch, traverse to Eastfield, doors serve;
  set main, traverse via Riverton; late throw ignored; timetable auto-route
  through; spur reverse in/out at cap; screenshots inspected.
- Lead re-runs perf gate + drives switches before commit.
