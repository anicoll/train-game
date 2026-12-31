import * as THREE from "three";
import "./style.css";
import { route } from "./track";
import type { Anchor, SwitchArm, SwitchDef, TrainLoc } from "./track";
import { BloodSim, BRAKE_DECEL, autoRoute } from "./sim";
import { gameCamera, type CamMode } from "./cameras";
import { POSTCARDS, World } from "./world";
import { Scenery } from "./scenery";
import { Train, LIVERIES } from "./train";
import { TrainAudio } from "./audio";
import { Hud, type MapPoint, type MinimapData, type PlayMode } from "./hud";

const app = document.getElementById("app")!;
const vignette = document.createElement("div");
vignette.id = "vignette";
document.body.appendChild(vignette);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.74;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const urlParams = new URLSearchParams(location.search);
const perfOff = urlParams.get("perf") === "off";
const fpsOn = urlParams.has("fps");

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xd9dfd0, 0.0006);
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 5200);

// Built by init() below in yielded chunks; every use is behind the title
// screen (Play stays disabled until init finishes), so these are only
// read after assignment.
let world: World;
let scenery: Scenery;
let train: Train;
const audio = new TrainAudio();
const blood = new BloodSim();

type Phase = "title" | "playing" | "paused" | "win";
let phase: Phase = "title";
let mode: PlayMode = "timetable";
let camMode: CamMode = 0; // 0 cab, 1 chase, 2 trackside
// ?cam=chase|trackside picks the starting camera (default cab, unchanged);
// used by the perf gate to measure non-cab viewpoints.
if (urlParams.get("cam") === "chase") camMode = 1;
else if (urlParams.get("cam") === "trackside") camMode = 2;
let lightsOn = false;
let doorsOpen = false;
let rainOn = false;
let rainAmt = 0;
let soundOn = true;
let hornHud = false;
let hornKey = false;
let hornSounding = false;

let loc: TrainLoc = { ...route.stations[0].at, dir: 1 };
let u = 0;
let accel = 0;
let targetIdx = 1;
let legStartLoc: TrainLoc = { ...loc };
const jEastSwitch: SwitchDef = route.switches.find((s) => s.node === route.jEastNode)!;
const sunnybrookSwitch: SwitchDef = route.switches.find((s) => s.node === route.sunnybrookNode)!;
// Timetable itinerary: timetable stations in station-array order
// (Sunnybrook, Oakham, City Central, Riverton, Hillcrest;
// Eastfield/Pier Head/Falls Halt are freeroam-only). Win condition
// follows this list, not all stations.
const itinerary: number[] = route.stations.map((_, i) => i).filter((i) => route.stations[i].timetable);
let itinPos = 0;
let reverseMode = false;
let prevEdge = loc.edge;
const qLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };

// Facing path queries run against the motion direction while
// reversing out of the spur (loc.dir itself stays canonical +1;
// the travel-history rope positions the train string).
function effectiveLoc(): TrainLoc {
  qLoc.edge = loc.edge;
  qLoc.s = loc.s;
  qLoc.dir = reverseMode ? -1 : loc.dir;
  return qLoc;
}

function onSpurEdge(): boolean {
  return route.edges[loc.edge].kind === "spur";
}

function resetLegFlags(): void {
  missedWarn = -1;
  legStartLoc = { ...loc };
  hornedThisLeg = false;
  lightsUsedThisLeg = false;
  approachSpeed = 99;
  peakBrakeDecel = 0;
}

// Freeroam destination: nearest station ahead on the taken path.
// Recomputed only on edge changes (destination fixes at node
// crossings), never per-frame argmin.
function recomputeFreeroamTarget(): void {
  const near = route.nearestStationAhead(effectiveLoc());
  if (near.idx < 0 || near.dist >= route.graphSpan) return;
  if (near.idx !== targetIdx) {
    targetIdx = near.idx;
    resetLegFlags();
  }
}

function speedNow(): number {
  return Math.abs(u);
}
let stars = 0;
let passengers = 0;
let paxShown = 0; // what the HUD counter reads while people are still boarding
let boardedHere = 0;
let bestStars = Number(localStorage.getItem("tg_best_stars") || 0);
let bestPax = Number(localStorage.getItem("tg_best_pax") || 0);
// Depot livery (Phase 3d): persisted palette index, loaded at
// startup and applied in init() before the first render.
const liveryRaw = Number(localStorage.getItem("tg_livery") || 0);
let liveryIndex = Number.isInteger(liveryRaw) && liveryRaw >= 0 && liveryRaw < LIVERIES.length ? liveryRaw : 0;
// Time of day (Phase 3g): freeroam preference tg_tod (0 Day, 1
// Golden, 2 Night); timetable forces Day without overwriting it.
const todRaw = Number(localStorage.getItem("tg_tod") || 0);
let todPref = Number.isInteger(todRaw) && todRaw >= 0 && todRaw < 3 ? todRaw : 0;
let lastTodMul = -1;
const TODTEXT = ["Daytime", "Golden hour!", "Night driving — mind the dark!"];
function applyTodMode(): void {
  const free = mode === "free";
  world.setTod(free ? todPref : 0, true);
  hud.setTod(free ? todPref : 0, !free);
  lastTodMul = -1;
}
let depotToastShown = false;
function liveryCss(n: number): string {
  return "#" + n.toString(16).padStart(6, "0");
}
function liveryPanelVisibleNow(): boolean {
  return phase === "playing" && onSpurEdge() && speedNow() < 0.35;
}
// Freeroam jobs (Phase 3e): host state is plain numbers; Blood
// (BloodSim.job) decides offers/destinations and transitions.
// Timetable: inert, no offers. sc counts freeroam serves.
const jobState = { ld: -1, od: -1, sc: 0, prev: -1, org: -1 };
const jobResult = { off: false, dst: -1, ld: -1, od: -1, done: false };
const JOB_NOUN: Record<string, string> = { Eastfield: "milk crates", "City Central": "parcels", "Pier Head": "beach boxes", "Falls Halt": "hiking packs" };
function jobNoun(idx: number): string {
  return JOB_NOUN[route.stations[idx].name] ?? "crates";
}
// Postcards + stamp book (Phase 3f): persisted bitmasks in
// localStorage (tg_postcards bits 0..4, tg_stamps bits 0..7 by
// station index); Blood coll() decides picks. Reset ride never
// clears either mask. Photo spots are session-only (photoMask),
// toast-only with no mesh.
const PK = "tg_postcards", SK = "tg_stamps";
let postMask = Number(localStorage.getItem(PK) || 0) | 0;
let stampMask = Number(localStorage.getItem(SK) || 0) | 0;
const stampNames = route.stations.map((s) => s.name);
// Photo spots as [name, anchor]; Lake view sits on the mountain
// viaduct just past the tunnel-2 exit portal (lakeS-21 leaves a
// 31 m entry gap to the Waterfall postcard at lakeS).
const PHOTOS: Array<[string, Anchor]> = [
  ["Lake view", { edge: route.mountainEdge, s: route.mountainLakeS - 21 }],
  ["Lighthouse", POSTCARDS[1][1]],
  ["Tunnel exit", { edge: route.mountainEdge, s: route.tunnels[1].s1l }],
];
let photoMask = 0;
// Collect/photo checks use optimistic distAlongPath (shortest
// graph path, ignoring switch selections): host play always faces
// canonical +1, so the forward optimistic distance is the
// drive-through distance for every loop/branch anchor.
function pop(m: number): number {
  let n = 0;
  while (m) m &= m - 1, n++;
  return n;
}
function answerJob(accept: boolean): void {
  if (phase !== "playing" || jobState.od < 0) return;
  const r = blood.job({ op: 1, ev: accept ? 1 : 3, ld: jobState.ld, od: jobState.od }, jobResult);
  jobState.ld = r.ld;
  jobState.od = r.od;
  hud.setJobCard(null);
  if (accept && jobState.ld >= 0) {
    train.setCrates(true);
    audio.ding();
  }
}
const servedSet = new Set<number>();
let servedAtStation = -1;
let hornedThisLeg = false;
let lightsUsedThisLeg = false;
let approachSpeed = 99;
let peakBrakeDecel = 0;
let emergLatched = false;
let effBrake = 0;
let effPower = 0;
let tutorialStep = -1; // -1 done, 0..3 active
let tutorialIdleT = 0;
let clicketyAcc = 0;
let toastAt = -10;
// Phase 2b2: junction-warning latch (switch id already dinged for
// this approach; -1 = re-armed), overspeed rising-edge latch, and
// the throttled minimap-dot accumulator + reused projection point.
let warnedSwitchId = -1;
let missedWarn = -1;
let wasOver = false;
let mapDotAcc = 0;
const mapPt: MapPoint = { nx: 0.5, ny: 0.5 };
let elapsed = 0;
let coachKey = "";

function stationErr(idx: number): number {
  return -route.signedDistTo(loc, route.stations[idx].at);
}

function inZone(idx: number): boolean {
  return Math.abs(stationErr(idx)) <= 34;
}

function nearestStationIdx(): number {
  let best = 0;
  let bd = Infinity;
  route.stations.forEach((st, i) => {
    const d = Math.abs(stationErr(i));
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

// Reused result object: callers read it immediately and never retain it,
// so the per-frame HUD update allocates nothing here.
const doorsAvail = { ok: false, idx: 0 };
function doorsAvailable(): { ok: boolean; idx: number } {
  const idx = nearestStationIdx();
  doorsAvail.ok = speedNow() < 0.35 && inZone(idx);
  doorsAvail.idx = idx;
  return doorsAvail;
}

function toast(text: string, now = false): void {
  if (!now && elapsed - toastAt < 1.2) return;
  toastAt = elapsed;
  hud.toast(text);
}

const startParam = new URLSearchParams(location.search).get("s");
const startRaw = startParam !== null ? Number(startParam) : NaN;
const startLoc: TrainLoc = startParam?.startsWith("city:")
  ? route.edgeLocAt(route.cityEdge, Number(startParam.slice(5)) || 0)
  : startParam?.startsWith("branch:")
  ? route.edgeLocAt(route.branchEdge, Number(startParam.slice(7)) || 0)
  : startParam?.startsWith("seaside:")
  ? route.edgeLocAt(route.seasideEdge, Number(startParam.slice(8)) || 0)
  : startParam?.startsWith("mtn:")
    ? route.edgeLocAt(route.mountainEdge, Number(startParam.slice(4)) || 0)
    : startParam?.startsWith("spur:")
    ? route.edgeLocAt(route.spurEdge, Number(startParam.slice(5)) || 0)
    : Number.isFinite(startRaw)
      ? route.locAtS(startRaw < 2 ? startRaw * route.length : startRaw)
      : { ...route.stations[0].at, dir: 1 };
if (startParam !== null) loc = { ...startLoc };
prevEdge = loc.edge;
route.seedHistory(loc);

function resetRide(): void {
  loc = { ...startLoc };
  u = 0;
  accel = 0;
  reverseMode = false;
  prevEdge = loc.edge;
  route.seedHistory(loc);
  if (mode === "timetable") {
    for (const sw of route.switches) route.setSwitch(sw.id, "through");
    itinPos = 0;
    let bd = Infinity;
    itinerary.forEach((i, p) => {
      const d = route.distAlongPath(loc, route.stations[i].at);
      if (d > 5 && d < bd) { bd = d; itinPos = p; targetIdx = i; }
    });
  } else {
    let bd = Infinity;
    route.stations.forEach((stn, i) => {
      const d = route.distAlongPath(loc, stn.at);
      if (d > 5 && d < bd) { bd = d; targetIdx = i; }
    });
  }
  legStartLoc = { ...loc };
  stars = 0;
  passengers = paxShown = 0;
  servedSet.clear();
  jobState.ld = -1; jobState.od = -1; jobState.sc = 0; jobState.prev = -1; jobState.org = -1;
  train.setCrates(false);
  hud.setJobCard(null);
  servedAtStation = -1;
  hornedThisLeg = false;
  lightsUsedThisLeg = false;
  approachSpeed = 99;
  peakBrakeDecel = 0;
  emergLatched = false;
  effBrake = 0;
  effPower = 0;
  hud.setEmergency("off");
  doorsOpen = false;
  lightsOn = false;
  hud.resetLevers();
  hud.setLightsOn(false);
  hud.setDoors(false, false, false);
  hud.setStars(0);
  hud.setPassengers(0);
  hud.showWin(false, 0, 0);
  hud.showPause(false);
  warnedSwitchId = -1;
  wasOver = false;
  depotToastShown = false;
  hud.setJunctionBanner(null);
  hud.setOverspeed(false);
  tutorialStep = mode === "timetable" && loc.edge === route.stations[0].at.edge && loc.s === route.stations[0].at.s ? 0 : -1;
  tutorialIdleT = 0;
  coachKey = "";
  applyTodMode();
  world.resetStations();
  train.pose(loc);
}

function startRide(m: PlayMode): void {
  mode = m;
  audio.ensure();
  resetRide();
  phase = "playing";
  hud.showTitle(false);
  hud.setGameHudVisible(true);
  toast(m === "timetable" ? `Next stop: ${route.stations[targetIdx].name} — mind the green zone!` : "Free roam! Visit any station you like.");
}

function setHorn(down: boolean): void {
  const was = hornSounding;
  hornSounding = down;
  if (down && !was) {
    audio.hornStart();
    if (scenery.crossingAheadDist(loc) < 120) {
      hornedThisLeg = true;
      if (scenery.waveAtCrossingNear(loc)) toast("Honk! The waiting cars waved back!");
    }
  }
  if (!down && was) audio.hornStop();
  hud.setHornActive(down);
}

function toggleLights(): void {
  lightsOn = !lightsOn;
  hud.setLightsOn(lightsOn);
  if (lightsOn && route.inTunnel(loc)) lightsUsedThisLeg = true;
  audio.ensure();
}

function toggleDoors(): void {
  if (doorsOpen) {
    doorsOpen = false;
    audio.doorWarning();
    audio.ding();
    return;
  }
  const av = doorsAvailable();
  if (!av.ok) {
    if (inZone(av.idx)) toast("Stop the train first, then open the doors!");
    else toast("Doors only open at a station!");
    return;
  }
  doorsOpen = true;
  audio.ding();
  serveAt(av.idx);
}

// STOP latches the emergency brake; pressing it again once the train is
// still releases it, with the lever back in the middle so nothing surges.
function toggleEmergency(): void {
  if (phase !== "playing") return;
  if (!emergLatched) {
    emergLatched = true;
    hud.setEmergency("stopping");
    toast("Emergency brake!", true);
  } else if (blood.emergencyRelease(speedNow(), 0, 0, true)) {
    emergLatched = false;
    hud.setEmergency("off");
    hud.resetLevers();
    audio.ding();
    toast("Brake released. Off we go!", true);
  } else {
    toast("Wait until the train has stopped, then press RELEASE.", true);
  }
}

function serveAt(idx: number): void {
  if (servedAtStation === idx) return;
  servedAtStation = idx;
  missedWarn = idx;
  const harsh = blood.harshBand(peakBrakeDecel);
  const gentle = approachSpeed < 9 && harsh === 0;
  const contextual = hornedThisLeg || lightsUsedThisLeg;
  const got = blood.stars(gentle, contextual);
  stars += got;
  const counts = world.serveStation(idx, loc);
  passengers += counts.boarded;
  let jobDone = "";
  if (mode === "free") {
    if (jobState.ld === idx) {
      const r = blood.job({ op: 1, ev: 2, at: true, ld: jobState.ld, od: jobState.od }, jobResult);
      jobState.ld = r.ld;
      jobState.od = r.od;
      if (r.done) {
        jobState.prev = idx;
        passengers += 1;
        train.setCrates(false);
        audio.ding();
        jobDone = `Delivered: ${jobNoun(jobState.org)}!`;
      }
    } else if (jobState.ld < 0 && jobState.od < 0) {
      const r = blood.job({ op: 0, sc: jobState.sc, org: idx, prev: jobState.prev, n: route.stations.length, ld: -1, od: -1 }, jobResult);
      if (r.off && r.dst >= 0) {
        jobState.od = r.dst;
        jobState.org = idx;
        hud.setJobCard(`${jobNoun(idx)} for ${route.stations[r.dst].name}!`);
      }
    }
    jobState.sc++;
  }
  servedSet.add(idx);
  hud.setStars(stars);
  // The count ticks up as each passenger actually steps aboard.
  paxShown = passengers - counts.boarded;
  boardedHere = 0;
  hud.setPassengers(paxShown);
  hud.bumpChip("stars");
  audio.celebrate(got);
  world.celebrate(loc, route.stations[idx].side, got);
  let note = `${counts.boarded} passengers are hopping aboard!`;
  if (harsh === 2) note += "<br>Ease off the brake for a gentle star!";
  if (jobDone) note += `<br>${jobDone}`;
  // Stamp book: first serve at a station stamps it (persisted bitmask).
  const sn = blood.coll(1, stampMask, idx);
  if (sn) {
    stampMask = sn;
    localStorage.setItem(SK, String(sn));
    hud.setStamps(sn, stampNames);
    note += `<br>New stamp: ${stampNames[idx]}! (${pop(sn)}/8)`;
  }
  hud.arrive([true, gentle, contextual], note);
  if (tutorialStep === 3) tutorialStep = -1;
}

function advanceTarget(fromIdx: number): void {
  if (mode === "timetable") {
    const p = itinerary.indexOf(fromIdx);
    if (p >= 0) itinPos = (p + 1) % itinerary.length;
    targetIdx = itinerary[itinPos];
  } else {
    targetIdx = (fromIdx + 1) % route.stations.length;
  }
  resetLegFlags();
}

function actionableSwitch(): { sw: SwitchDef; onSpurCtx: boolean } | null {
  if (onSpurEdge()) return { sw: sunnybrookSwitch, onSpurCtx: true };
  const nj = route.nextJunction(loc);
  if (nj && nj.dist <= route.switchThrowRange()) {
    return { sw: route.switchById(nj.switchId), onSpurCtx: false };
  }
  return null;
}

// Throw request (HUD buttons / ArrowLeft / ArrowRight): applied
// atomically between substeps by the track selection itself.
// Timetable throws are toast-and-ignore; locked or out-of-range
// throws never derail the train.
function requestThrow(id: number, arm: SwitchArm): void {
  if (phase !== "playing") return;
  const sw = route.switchById(id);
  if (sw.selected === arm) { audio.notch(); return; }
  if (mode === "timetable") {
    toast("Timetable service — the route is set automatically at junctions.");
    return;
  }
  const onSpurCtx = onSpurEdge() && id === sunnybrookSwitch.id;
  const aheadOk = onSpurCtx || route.distToSwitchAhead(loc, sw) <= route.switchThrowRange();
  const locked = route.isSwitchLocked(loc, sw);
  if (blood.canThrow(locked, aheadOk)) {
    route.setSwitch(id, arm);
    audio.ding();
    toast(arm === "through" ? "Points set — main line." : `Points set — ${route.armDestination(id, arm)}.`, true);
  } else if (locked) {
    toast("Points locked — the train is over the junction!", true);
  } else {
    toast("Too far from the junction to change the points.", true);
  }
}

// Depot livery change: only while stopped on the spur (the
// panel is hidden otherwise, so this guard is belt-and-braces
// for the 1-5 keys). Applies immediately, persists tg_livery.
function setLivery(index: number, announce: boolean): void {
  const p = train.applyLivery(index);
  liveryIndex = train.liveryIndex;
  localStorage.setItem("tg_livery", String(liveryIndex));
  hud.setLiveryName(p.name);
  hud.setLiveryPanel(liveryPanelVisibleNow(), liveryIndex);
  if (announce) {
    audio.ding();
    toast(`Livery changed — ${p.name}!`, true);
  }
}

function requestLivery(index: number): void {
  if (!liveryPanelVisibleNow()) return;
  setLivery(index, true);
}

// Spur reverse toggle: Blood-gated to standstill on the spur.
// While active, lever-up power drives canonical-backward at the
// 2.5 m/s reverse cap; the brake lever is unchanged.
function toggleReverseMode(): void {
  if (phase !== "playing" || !onSpurEdge()) return;
  if (blood.reverseAllowed(2, u * loc.dir)) {
    reverseMode = !reverseMode;
    audio.notch();
    toast(reverseMode ? "Reverse drive — lever up goes backwards. Brake to stop." : "Forward drive.", true);
  } else {
    toast("Stop the train first, then toggle REVERSE!", true);
  }
}

function togglePause(): void {
  if (phase === "playing") {
    phase = "paused";
    hud.showPause(true);
    setHorn(false);
    hornHud = false; hornKey = false;
  } else if (phase === "paused") {
    phase = "playing";
    hud.showPause(false);
  }
}

function toggleRain(): void {
  rainOn = !rainOn;
  toast(rainOn ? "Rain on!" : "Rain off!");
  hud.setRainOn(rainOn);
  world.setWet(rainOn);
  audio.setRain(rainOn);
}

function resetToLastStation(): void {
  const idx = servedSet.size ? [...servedSet][servedSet.size - 1] : 0;
  loc = { ...route.stations[idx].at, dir: 1 };
  u = 0;
  reverseMode = false;
  prevEdge = loc.edge;
  route.seedHistory(loc);
  warnedSwitchId = -1;
  hud.setJunctionBanner(null);
  emergLatched = false;
  hud.setEmergency("off");
  doorsOpen = false;
  servedAtStation = -1;
  hud.resetLevers();
  hud.setDoors(false, false, false);
  if (mode === "timetable") {
    const p = itinerary.indexOf(idx);
    if (p >= 0) {
      itinPos = (p + 1) % itinerary.length;
      targetIdx = itinerary[itinPos];
      resetLegFlags();
    } else {
      advanceTarget(idx);
    }
  } else {
    const keep = targetIdx;
    targetIdx = -1;
    recomputeFreeroamTarget();
    if (targetIdx < 0) { targetIdx = keep; resetLegFlags(); }
  }
  toast(`Back at ${route.stations[idx].name}. Off you go!`);
}

let lastNotchPower = 0;
let lastNotchBrake = 0;
let hud: Hud;
function buildHud(): Hud {
  return new Hud({
  onPlay: (m) => { audio.ensure(); startRide(m); },
  onResume: () => togglePause(),
  onRestart: () => { audio.ensure(); resetRide(); phase = "playing"; hud.showPause(false); },
  onKeepDriving: () => { phase = "playing"; hud.showWin(false, 0, 0); servedSet.clear(); legStartLoc = { ...loc }; hornedThisLeg = false; lightsUsedThisLeg = false; approachSpeed = 99; peakBrakeDecel = 0; },
  onCamera: () => { camMode = (camMode + 1) % 3; toast(["Cab view", "Chase view", "Trackside view"][camMode]); },
  onRain: () => toggleRain(),
  onSound: () => {
    soundOn = !soundOn;
    audio.setMuted(!soundOn);
    hud.setSoundOn(soundOn);
  },
  onPause: () => togglePause(),
  onHorn: (down) => { hornHud = down; if (phase === "playing") setHorn(down || hornKey); },
  onLights: () => { if (phase === "playing") toggleLights(); },
  onDoors: () => { if (phase === "playing") toggleDoors(); },
  onEmergency: toggleEmergency,
  onLever: (kind, value) => {
    if (kind === "power" && Math.abs(value - lastNotchPower) > 0.05) { lastNotchPower = value; audio.notch(); }
    if (kind === "brake" && Math.abs(value - lastNotchBrake) > 0.05) { lastNotchBrake = value; audio.notch(); }
  },
  onThrowSwitch: (id, arm) => requestThrow(id, arm),
  onToggleReverse: () => toggleReverseMode(),
  onLivery: (i) => requestLivery(i),
  onJob: (accept) => answerJob(accept),
  onTod: (i) => {
    if (mode !== "free") return;
    todPref = i;
    localStorage.setItem("tg_tod", String(i));
    world.setTod(i, false);
    hud.setTod(i, false);
    audio.ensure();
    audio.ding();
    hud.toast(TODTEXT[i]);
  },
  });
}

window.addEventListener("keydown", (e) => {
  audio.ensure();
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter"].includes(e.code)) e.preventDefault();
  if (e.code === "KeyP" || e.code === "Escape") { if (phase === "playing" || phase === "paused") togglePause(); return; }
  if (phase !== "playing") return;
  switch (e.code) {
    case "ArrowUp": hud.setLeverValue(hud.lever + 0.2); break;
    case "ArrowDown": hud.setLeverValue(hud.lever - 0.2); break;
    case "ArrowLeft":
    case "ArrowRight": {
      const a = actionableSwitch();
      if (a) requestThrow(a.sw.id, (e.code === "ArrowLeft") === (route.divergeSide(a.sw.id) === "left") ? "diverge" : "through");
      break;
    }
    case "Space": if (!e.repeat) { hornKey = true; setHorn(true); } break;
    case "KeyL": if (!e.repeat) toggleLights(); break;
    case "Enter": case "KeyD": if (!e.repeat) toggleDoors(); break;
    case "Digit1": requestLivery(0); break;
    case "Digit2": requestLivery(1); break;
    case "Digit3": requestLivery(2); break;
    case "Digit4": requestLivery(3); break;
    case "Digit5": requestLivery(4); break;
    case "KeyC": if (!e.repeat) { camMode = (camMode + 1) % 3; toast(["Cab view", "Chase view", "Trackside view"][camMode]); } break;
    case "KeyW": if (!e.repeat) toggleRain(); break;
    case "KeyM": if (!e.repeat) { soundOn = !soundOn; audio.setMuted(!soundOn); hud.setSoundOn(soundOn); } break;
    case "ShiftLeft": case "ShiftRight": if (!e.repeat) toggleEmergency(); break;
    case "KeyR": if (!e.repeat) resetToLastStation(); break;
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") { hornKey = false; setHorn(hornHud); }
});
window.addEventListener("pointerdown", () => audio.ensure(), { passive: true });
window.addEventListener("blur", () => { hornKey = false; setHorn(hornHud); });
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const tmpLoco = new THREE.Vector3();
const tmpTan = new THREE.Vector3();
const tmpMark = new THREE.Vector3();
const markLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };
const tailLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };

// Stopping marker: full-brake predicted stop point, one ring mesh.
// Hidden at standstill and off-play, so standstill viewpoints pay nothing.
const markerMat = new THREE.MeshBasicMaterial({ color: 0xffb03a, transparent: true, opacity: 0.98, depthWrite: false });
const marker = new THREE.Mesh(new THREE.RingGeometry(0.9, 3.2, 40), markerMat);
marker.rotation.x = -Math.PI / 2;
marker.renderOrder = 5;
marker.visible = false;
scene.add(marker);

function updateMarker(): void {
  const show = phase === "playing" && speedNow() >= 1;
  marker.visible = show;
  if (!show) return;
  const q = effectiveLoc();
  const stopDist = blood.stoppingDistance(speedNow(), route.gradeAt(loc) * (reverseMode ? -1 : loc.dir), 1.0);
  const stopLoc = route.locAhead(q, stopDist, markLoc);
  const distT = route.distAlongPath(q, route.stations[targetIdx].at);
  const err = stopDist - distT;
  markerMat.color.setHex(Math.abs(err) <= 34 ? 0x53e06a : 0xffb03a);
  route.posAt(stopLoc, tmpMark);
  marker.position.set(tmpMark.x, tmpMark.y + 1.35, tmpMark.z);
}

function updateCamera(dt: number, docked = false): void {
  gameCamera(camera, dt, {
    loc, v: speedNow(), elapsed,
    title: phase === "title",
    mode: camMode,
    docked,
    // The target has already moved on to the next stop once doors open.
    dockSide: route.stations[servedAtStation >= 0 ? servedAtStation : targetIdx].side,
    cabWorld: (out) => train.cabWorld(out),
  });
}

function updateCoach(dt: number): void {
  let text: string | null = null;
  let target: "power" | "brake" | "doors" | "horn" | "lights" | "stop" | null = null;
  let key = "none";
  const v = speedNow();
  const st = route.stations[targetIdx];
  const distT = onSpurEdge() ? Infinity : route.distAlongPath(loc, st.at);
  const sd = blood.stoppingDistance(v, route.gradeAt(loc) * loc.dir, 1);
  if (emergLatched) {
    if (v <= 0.05 && !doorsOpen) { text = "Press RELEASE to get going again!"; target = "stop"; key = "release"; }
  } else if (tutorialStep >= 0) {
    tutorialIdleT += dt;
    if (tutorialStep === 0) { text = "Push the lever UP to go!"; target = "power"; key = "t0"; }
    else if (tutorialStep === 1) { text = "Push the lever up again — feel the speed!"; target = "power"; key = "t1"; }
    else if (tutorialStep === 2 && distT <= sd * 2 + 80) { text = "Nearly there — push the lever DOWN (back) to brake gently!"; target = "brake"; key = "t2"; }
    else if (tutorialStep === 3) { text = "You stopped! Open the DOORS — passengers are waiting!"; target = "doors"; key = "t3"; }
  } else if (v < 0.35 && distT > 34 && distT < 170) {
    text = "Push POWER gently to creep into the station!"; target = "power"; key = "creep";
  } else if (v > 3 && distT > 2 && distT <= sd * 1.3 + 40 && hud.brake < 0.05) {
    text = "Brake now — your station is ahead!"; target = "brake"; key = "brakenow";
  } else if (lightsOn === false && route.nearTunnelAhead(loc, 110)) {
    text = "Tunnel ahead — switch the LIGHTS on!"; target = "lights"; key = "tunnel";
  } else if (!hornedThisLeg && scenery.crossingAheadDist(loc) < 150) {
    text = "Crossing ahead — sound the HORN!"; target = "horn"; key = "crossing";
  } else if (doorsOpen && hud.power > 0.05) {
    text = "Close the doors to drive away!"; target = "doors"; key = "doorsclose";
  }
  if (text && key === coachKey && tutorialIdleT > 0) {
    // keep current coach; idle re-pulse handled by re-applying below
  }
  const cur = key + "|" + (text ?? "");
  if (cur !== coachKey || (text !== null && tutorialIdleT > 8)) {
    hud.coach(text, target);
    coachKey = cur;
    tutorialIdleT = 0;
  }
  if (!text) coachKey = "none|";
}

const simInp = { dt: 0, power: 0, brake: 0, doors: false, grade: 0, reverse: false, speedLimit: 0 };
const simState = { s: 0, v: 0, accel: 0 };
const simOut = { s: 0, v: 0, accel: 0 };

const assistInp = { brake: 0, power: 0, v: 0, signedDist: 0, grade: 0 };
const assistOut = { brake: 0, power: 0 };

function stepGame(dt: number): void {
  if (emergLatched) hud.setEmergency(speedNow() <= 0.05 ? "stopped" : "stopping");
  // Timetable auto-route: Blood auto_route stays mode-only
  // (0 = automatic in timetable); the host picks the arm serving
  // the next unserved itinerary station by per-arm optimistic
  // distAlongPath to it, well before arrival and never while
  // locked over the node. Next-unserved (not current target) so
  // the J-City points are already set for City Central while the
  // doors are still open at Oakham — Oakham->J-City is now 65 m,
  // inside the 84 m lock length; the reasoning still holds: the
  // points are set while the train stands at Oakham. (At
  // Sunnybrook the spur arm is unreachable, so through wins.)
  if (mode === "timetable" && autoRoute(true) === 0) {
    const nj = route.nextJunction(loc);
    if (nj && nj.dist < 600) {
      const sw = route.switchById(nj.switchId);
      if (!route.isSwitchLocked(loc, sw)) {
        const effIdx = itinerary.slice(itinPos).find((i) => !servedSet.has(i)) ?? targetIdx;
        const tgt = route.stations[effIdx].at;
        const dThrough = route.distAlongPath({ edge: sw.through, s: 0, dir: 1 }, tgt, true);
        const dDiverge = route.distAlongPath({ edge: sw.diverge, s: 0, dir: 1 }, tgt, true);
        const want: SwitchArm = dDiverge < dThrough ? "diverge" : "through";
        if (sw.selected !== want) route.setSwitch(sw.id, want);
      }
    }
  }
  let brakeCmd = 0;
  let powerCmd = 0;
  if (emergLatched) {
    brakeCmd = 1.5;
    powerCmd = 0;
  } else if (onSpurEdge()) {
    // No station assist on the spur: lever up is reverse power
    // while reverseMode, brake lever unchanged.
    brakeCmd = hud.brake;
    powerCmd = hud.power;
  } else {
    assistInp.brake = hud.brake;
    assistInp.power = hud.power;
    assistInp.v = speedNow();
    assistInp.signedDist = route.signedDistTo(loc, route.stations[targetIdx].at);
    assistInp.grade = route.gradeAt(loc) * loc.dir;
    const a = blood.assist(assistInp, assistOut);
    brakeCmd = a.brake;
    powerCmd = a.power;
  }
  effBrake = brakeCmd;
  effPower = powerCmd;
  if (u !== 0) peakBrakeDecel = Math.max(peakBrakeDecel, brakeCmd * BRAKE_DECEL);
  let remaining = dt;
  while (remaining > 0) {
    const h = Math.min(remaining, 1 / 120);
    remaining -= h;
    let power = powerCmd;
    if (tutorialStep === 0 && hud.power > 0.15) { tutorialStep = 1; tutorialIdleT = 0; }
    if (tutorialStep === 1 && speedNow() > 6) { tutorialStep = 2; tutorialIdleT = 0; }
    if (tutorialStep === 0) power = Math.min(power, 0.45);
    if (tutorialStep === 1) power = Math.min(power, 0.75);
    // Graph substep: clamp the step to the distance remaining on the
    // current edge (at the current speed), step the signed physics
    // with trackLen=0 (the host owns edge transfer), then walk the
    // canonical displacement with locAhead so a node crossing
    // transfers edges inside this same 1/120 substep. Acceleration
    // overshoot within a clamped step is carried by the walk.
    let tLeft = h;
    let guard = 0;
    while (tLeft > 0 && guard++ < 4) {
      const edge = route.edges[loc.edge];
      // Buffer stop absorbs forward motion at the spur dead end.
      if (edge.kind === "spur" && u > 0 && loc.s >= edge.length - 1e-9) u = 0;
      const remMotion = u > 0 ? edge.length - loc.s : u < 0 ? loc.s : Infinity;
      const dtStep = Math.abs(u) > 0 ? Math.min(tLeft, remMotion / Math.abs(u)) : tLeft;
      if (dtStep <= 0) {
        route.advanceWithHistory(loc, (u < 0 ? -1 : 1) * loc.dir * 1e-9);
        continue;
      }
      simInp.dt = dtStep;
      simInp.power = power;
      simInp.brake = doorsOpen ? 1 : brakeCmd; // open doors hold the train, even on a slope
      simInp.doors = doorsOpen;
      simInp.grade = route.gradeAt(loc);
      simInp.reverse = reverseMode;
      simInp.speedLimit = edge.speedLimit;
      simState.s = loc.s; simState.v = u; simState.accel = accel;
      blood.step(simInp, simState, 0, simOut);
      u = simOut.v;
      accel = simOut.accel;
      tLeft -= dtStep;
      route.advanceWithHistory(loc, u * dtStep * loc.dir);
    }
  }

  // Edge change = node crossing: reverseMode auto-clears back on
  // mainline track (u clamps to 0 next physics step); the freeroam
  // destination fixes to the nearest station on the taken path.
  if (loc.edge !== prevEdge) {
    prevEdge = loc.edge;
    if (reverseMode && !onSpurEdge()) reverseMode = false;
    if (mode === "free") recomputeFreeroamTarget();
  }

  // Photo spots first (once per session, toast only), then
  // postcards: forward optimistic distance, so a plain
  // drive-through at any speed collects. Direct hud.toast bypasses
  // the shared throttle so a same-frame pair never swallows one.
  for (let i = 0; i < PHOTOS.length; i++) {
    if (!(photoMask >> i & 1) && route.distAlongPath(loc, PHOTOS[i][1], true) <= 40) {
      photoMask |= 1 << i;
      hud.toast(`📸 Photo spot — ${PHOTOS[i][0]}!`);
    }
  }
  for (let i = 0; i < POSTCARDS.length; i++) {
    if (postMask >> i & 1) continue;
    const d = route.distAlongPath(loc, POSTCARDS[i][1], true);
    if (d <= 30) {
      const nm = blood.coll(0, postMask, i, d);
      if (nm) {
        postMask = nm;
        localStorage.setItem(PK, String(nm));
        world.setCards(nm);
        audio.ding();
        hud.toast(`Postcard! ${POSTCARDS[i][0]} (${pop(nm)}/5)`);
      }
    }
  }

  const distT = route.distAlongPath(loc, route.stations[targetIdx].at);
  if (distT < 55) approachSpeed = Math.min(approachSpeed, speedNow());
  if (route.inTunnel(loc) && lightsOn) lightsUsedThisLeg = true;

  if (tutorialStep === 2 && speedNow() < 0.35 && inZone(targetIdx)) { tutorialStep = 3; tutorialIdleT = 0; }
  if (servedAtStation >= 0 && !inZone(servedAtStation) && Math.abs(stationErr(servedAtStation)) > 60) {
    servedAtStation = -1;
  }
  // Missed-stop feedback: target passed beyond the zone without a
  // serve this pass — say so once (re-armed once back ahead of it).
  if (!onSpurEdge()) {
    const eMiss = stationErr(targetIdx);
    if (eMiss < 0) missedWarn = -1;
    else if (eMiss > 34 && eMiss < 300 && missedWarn !== targetIdx && servedAtStation !== targetIdx) {
      missedWarn = targetIdx;
      hud.toast(`You missed ${route.stations[targetIdx].name}! Press R to ride back.`);
    }
  }
  if (mode === "timetable") {
    const err = stationErr(targetIdx);
    if (servedSet.has(targetIdx) && !doorsOpen) {
      const done = itinerary.every((i) => servedSet.has(i));
      advanceTarget(targetIdx);
      if (done && phase === "playing") {
        phase = "win";
        hud.showWin(true, stars, passengers);
        const records: string[] = [];
        if (stars > bestStars) { bestStars = stars; localStorage.setItem("tg_best_stars", String(stars)); records.push(`New best: ★ ${stars}!`); }
        if (passengers > bestPax) { bestPax = passengers; localStorage.setItem("tg_best_pax", String(passengers)); records.push(`Most passengers: ${passengers}!`); }
        if (records.length) toast(records.join(" "));
        audio.celebrate();
        setHorn(false);
      }
    } else if (!servedSet.has(targetIdx) && err > 55) {
      advanceTarget(targetIdx);
    }
  }

  clicketyAcc += speedNow() * dt;
  if (clicketyAcc > 25 && speedNow() > 3) {
    clicketyAcc = 0;
    audio.clickety();
  }
  audio.setDriving(hud.power, speedNow());
  audio.setBraking(brakeCmd, speedNow());
  audio.setWind(speedNow());
}

const clock = new THREE.Clock();
let perfFrames = 0;
let perfTime = 0;
let perfTier = 0;
let perfWindows = 0;
let totalFrames = 0;
let lastFps = 60;
let shadowDirtyNow = true;

function applyPerfTier(): void {
  if (perfTier === 1) {
    renderer.setPixelRatio(1.0);
  } else if (perfTier === 2) {
    renderer.setPixelRatio(0.85);
    world.sun.shadow.mapSize.set(1024, 1024);
    world.sun.shadow.map?.dispose();
    world.sun.shadow.map = null;
    scenery.setCloudsVisible(false);
  } else if (perfTier === 3) {
    renderer.setPixelRatio(0.75);
    scenery.setGrassVisible(false);
    world.sun.castShadow = false;
  } else if (perfTier >= 4) {
    renderer.setPixelRatio(0.6);
  }
  shadowDirtyNow = true;
}

const fpsEl = ((): HTMLDivElement | null => {
  if (!fpsOn) return null;
  const d = document.createElement("div");
  d.id = "fpsHud";
  d.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:60;font:600 12px ui-monospace,monospace;color:#dff3ff;background:rgba(8,14,20,.55);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre";
  document.body.appendChild(d);
  return d;
})();
let fpsUiT = 0;

function animate(): void {
  requestAnimationFrame(animate);
  const perfDt = clock.getDelta();
  const rawDt = Math.min(perfDt, 0.05);
  elapsed += rawDt;
  totalFrames++;

  perfFrames++; perfTime += perfDt;
  if (perfTime > 2.5) {
    const avg = perfTime / Math.max(1, perfFrames);
    const fps = 1 / Math.max(0.001, avg);
    lastFps = fps;
    perfWindows++;
    if (!perfOff && perfWindows > 1 && fps < 24 && perfTier < 4) {
      perfTier++;
      applyPerfTier();
    }
    perfFrames = 0; perfTime = 0;
  }

  if (phase === "playing") {
    stepGame(rawDt);
    updateCoach(rawDt);
  }
  if (phase !== "paused") {
    train.pose(loc);
    train.update(rawDt, phase === "playing" ? speedNow() : 0, effPower, effBrake, lightsOn, doorsOpen, rainOn);
    world.update(rawDt, loc, targetIdx, !doorsOpen);
    const bell = scenery.update(rawDt, loc, rainOn, camera.position);
    if (bell && phase === "playing") audio.bell();
    const bellNear = phase === "playing" && route.crossings.some((c) => route.distAlongPath(loc, c.at) < 175 || route.distAlongPath(route.locBehind(loc, 74, tailLoc), c.at) < 92);
    audio.setCrossingBell(bellNear);
  } else {
    world.updateTod(rawDt);
  }

  rainAmt += ((rainOn ? 1 : 0) - rainAmt) * Math.min(1, rawDt * 1.5);
  const dry = world.tunnelDark;
  world.sun.intensity = THREE.MathUtils.lerp(world.todSunI, world.todSunWet, rainAmt) * (1 - dry * 0.88);
  world.hemi.intensity = THREE.MathUtils.lerp(world.todHemiI, world.todHemiWet, rainAmt) * (1 - dry * 0.72);
  scene.environmentIntensity = world.todEnv * (1 - dry * 0.85);
  (scene.fog as THREE.FogExp2).density = THREE.MathUtils.lerp(world.todFogD, world.todFogWet, rainAmt);
  if (world.todActive()) shadowDirtyNow = true;
  if (Math.abs(world.todLamp - lastTodMul) > 0.002) { lastTodMul = world.todLamp; scenery.applyTod(lastTodMul); }
  world.rainSky.value = rainAmt;

  updateMarker();
  const av = doorsAvailable();
  updateCamera(rawDt, speedNow() < 0.35 && av.ok && doorsOpen);

  const kmh = speedNow() * 3.6;
  hud.setSpeed(kmh);
  const st = route.stations[targetIdx];
  const legLen = Math.max(1, route.distAlongPath(legStartLoc, st.at));
  const distNow = route.distAlongPath(effectiveLoc(), st.at);
  const progress = mode === "free" ? 1 - Math.min(1, distNow / 500) : 1 - Math.min(1, distNow / legLen);
  const spurNow = onSpurEdge();
  hud.setStation(spurNow ? "Depot spur" : st.name, spurNow ? 0 : progress, spurNow ? -1 : distNow, inZone(targetIdx), mode, doorsOpen && servedAtStation === targetIdx);
  hud.setDoors(doorsOpen, tutorialStep === 3 || (av.ok && servedAtStation !== av.idx), !av.ok && !doorsOpen);
  hud.setRainGlass(rainOn && camMode === 0 && phase !== "title");
  hud.setReverseButton(phase === "playing" && spurNow, reverseMode);
  // Depot livery panel: shown only while stopped on the spur;
  // the toast hint fires once per spur stop (re-armed when the
  // panel hides), deferring past the shared toast throttle so
  // the start-of-ride toast cannot swallow it.
  const liveryVis = liveryPanelVisibleNow();
  hud.setLiveryPanel(liveryVis, liveryIndex);
  if (liveryVis && !depotToastShown && elapsed - toastAt >= 1.2) {
    toast("Depot! Pick a livery.");
    depotToastShown = true;
  }
  if (!liveryVis) depotToastShown = false;
  const actSw = phase === "playing" ? actionableSwitch() : null;
  if (actSw) {
    const sw = actSw.sw;
    hud.setRoutePanel({
      visible: mode !== "timetable",
      title: sw.node === route.jCityNode ? "City junction" : sw.node === route.jSeaNode ? "Seaside junction" : sw.node === route.jMtnNode ? "Mountain junction" : sw.id === jEastSwitch.id ? "Eastfield junction" : "Sunnybrook depot points",
      divergeLabel: actSw.onSpurCtx ? "Depot" : route.armDestination(sw.id, "diverge"),
      throughLabel: actSw.onSpurCtx ? "Main line" : route.armDestination(sw.id, "through"),
      selected: sw.selected,
      disabled: mode === "timetable",
      switchId: sw.id,
      divergeSide: route.divergeSide(sw.id),
    });
  } else {
    hud.setRoutePanel({ visible: false, title: "", divergeLabel: "", throughLabel: "", selected: "through", disabled: false, switchId: -1 });
  }

  // Minimap dot at ~10 Hz (accumulator; reuses mapPt/tmpLoco, no
  // per-frame allocation beyond numbers).
  mapDotAcc += rawDt;
  if (mapDotAcc >= 0.1) {
    mapDotAcc = 0;
    route.posAt(loc, tmpLoco);
    const mp = hud.projectToMap(tmpLoco.x, tmpLoco.z, mapPt);
    hud.setMapDot(mp.nx, mp.ny);
  }

  // Junction-ahead warning (Phase 2b2): Blood threshold gate, dinged
  // once per approach; re-arms after passing the node or when the
  // next junction is again >300 m away. Banner text follows the
  // selected arm live, so a throw flips it immediately.
  let bannerText: string | null = null;
  if (phase === "playing") {
    const nj = route.nextJunction(effectiveLoc());
    if (nj && nj.dist > 300) warnedSwitchId = -1;
    if (nj && blood.junctionWarn(nj.dist, true)) {
      const sw = route.switchById(nj.switchId);
      if (warnedSwitchId !== nj.switchId) {
        warnedSwitchId = nj.switchId;
        audio.ding();
      }
      const dest = mode === "timetable"
        ? route.stations[itinerary.slice(itinPos).find((i) => !servedSet.has(i)) ?? targetIdx].name
        : route.armDestination(sw.id, sw.selected);
      bannerText = mode === "timetable" ? `Points set for ${dest}` : `Junction ahead — ${dest} set ◀ ▶ to change`;
    }
  }
  hud.setJunctionBanner(phase === "playing" ? bannerText : null);

  // Overspeed (Phase 2b2): facing speed |u| vs current edge limit.
  // Danger readout while over; toast on the rising edge only (the
  // shared toast throttle still applies), clears automatically.
  const edgeNow = route.edges[loc.edge];
  const overNow = phase === "playing" && blood.overspeedBand(speedNow(), edgeNow.speedLimit) === 1;
  hud.setOverspeed(overNow, edgeNow.speedLimit);
  if (overNow && !wasOver) {
    toast(edgeNow.kind === "branch" ? `Branch limit ${edgeNow.speedLimit} — ease off!` : `Limit ${edgeNow.speedLimit} — ease off!`);
  }
  wasOver = overNow;

  // The cab interior is only visible from the cab or from ahead of the
  // loco (through the windshield); hide it in chase/behind views.
  let cabVis = camMode === 0;
  if (!cabVis) {
    route.posAt(loc, tmpLoco);
    route.tanAt(loc, tmpTan);
    cabVis = (camera.position.x - tmpLoco.x) * tmpTan.x + (camera.position.z - tmpLoco.z) * tmpTan.z > 0;
  }
  train.setCabVisible(cabVis);

  // The shadow camera is snapped to the train and the world is static, so
  // the shadow map only needs re-rendering while something inside it moves.
  shadowDirtyNow = shadowDirtyNow
    || (phase !== "paused" && (speedNow() > 0.005 || train.doorsMoving || world.passengersAnimating || scenery.nearbyMotion(loc)))
    || totalFrames < 3;
  renderer.shadowMap.needsUpdate = shadowDirtyNow;
  shadowDirtyNow = false;

  renderer.render(scene, camera);

  if (fpsEl) {
    fpsUiT += rawDt;
    if (fpsUiT > 0.5) {
      fpsUiT = 0;
      const info = renderer.info;
      fpsEl.textContent = `${lastFps.toFixed(0)} fps · tier ${perfTier}${perfOff ? " (perf off)" : ""}\n${info.render.calls} calls · ${(info.render.triangles / 1000).toFixed(0)}k tris`;
    }
  }
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => { requestAnimationFrame(() => resolve()); });

// Chunked init: the HUD (with Play disabled and the loading label) is
// created first and painted before any heavy build step runs; each major
// step then yields a frame. __trainGame is published only once the world
// is fully built — the perf gate waits on it — and Play enables with it.
// Minimap data contract (Phase 2b2): edge sample polylines +
// station/junction world XZ passed once to hud.setMinimap.
function buildMinimapData(): MinimapData {
  const v = new THREE.Vector3();
  return {
    edges: route.edges.map((e) => ({
      kind: e.kind,
      points: e.samples.map((s): [number, number] => [s.x, s.z]),
    })),
    stations: route.stations.map((st) => {
      route.posAt({ edge: st.at.edge, s: st.at.s, dir: 1 }, v);
      return {
        name: st.name,
        short: st.name === "Sunnybrook" ? "Sunny" : st.name,
        x: v.x, z: v.z, color: st.color, timetable: st.timetable,
      };
    }),
    junctions: route.switches.map((sw) => {
      route.posAtEdgeS(sw.incoming, route.edges[sw.incoming].length, v);
      return { switchId: sw.id, x: v.x, z: v.z, selected: sw.selected };
    }),
  };
}

async function init(): Promise<void> {
  hud = buildHud();
  hud.setLiveryOptions(
    LIVERIES.map((p) => ({ name: p.name, body: liveryCss(p.body), accent: liveryCss(p.accent) })),
    liveryIndex,
  );
  hud.setLiveryName(LIVERIES[liveryIndex].name);
  hud.setMinimap(buildMinimapData());
  hud.setStamps(stampMask, stampNames);
  blood.init(`${import.meta.env.BASE_URL}sim.wasm`).then(() => {
    hud.setCoreLabel(`Simulation core: ${blood.label}`);
  });
  await nextFrame();

  world = new World(scene, renderer);
  world.onBoard = () => {
    paxShown = Math.min(passengers, paxShown + 1);
    hud.setPassengers(paxShown);
    hud.bumpChip("pax");
    audio.hopOn(boardedHere++);
  };
  await world.build(nextFrame);
  scene.add(world.group);
  world.setCards(postMask);
  world.rememberDry();
  await nextFrame();

  scenery = new Scenery();
  await scenery.build(nextFrame);
  scene.add(scenery.group);
  await nextFrame();

  train = new Train(scene.environment as THREE.Texture);
  await train.build(nextFrame);
  // Apply the persisted livery before the first render (animate
  // starts below, after __trainGame is published).
  train.applyLivery(liveryIndex);
  liveryIndex = train.liveryIndex;
  hud.setLiveryName(LIVERIES[liveryIndex].name);
  scene.add(train.group);
  await nextFrame();

  train.pose(loc);
  updateCamera(0.016);
  hud.setPlayEnabled(true);
  (window as unknown as { __trainGame?: unknown }).__trainGame = {
    renderer, scene, camera, route,
    getState: () => ({
      edge: loc.edge, s: loc.s, dir: loc.dir, u, reverseMode, targetIdx, livery: liveryIndex,
      switches: route.switches.map((s) => s.selected),
    }),
  };
  (window as unknown as { __trainAudio?: unknown }).__trainAudio = audio;
  animate();
}
void init();
