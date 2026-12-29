import * as THREE from "three";
import "./style.css";
import { route } from "./track";
import { BloodSim, stationAssistBrake, stationStars } from "./sim";
import { World } from "./world";
import { Scenery } from "./scenery";
import { Train } from "./train";
import { TrainAudio } from "./audio";
import { Hud, type PlayMode } from "./hud";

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
renderer.toneMappingExposure = 0.65;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const urlParams = new URLSearchParams(location.search);
const perfOff = urlParams.get("perf") === "off";
const fpsOn = urlParams.has("fps");

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xbccfe0, 0.00065);
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 5200);

const world = new World(scene, renderer);
scene.add(world.group);
world.rememberDry();
const scenery = new Scenery();
scene.add(scenery.group);
const train = new Train(scene.environment as THREE.Texture);
scene.add(train.group);
const audio = new TrainAudio();
const blood = new BloodSim();

type Phase = "title" | "playing" | "paused" | "win";
let phase: Phase = "title";
let mode: PlayMode = "timetable";
let camMode = 0; // 0 cab, 1 chase, 2 trackside
let lightsOn = false;
let doorsOpen = false;
let rainOn = false;
let rainAmt = 0;
let soundOn = true;
let hornHud = false;
let hornKey = false;
let hornSounding = false;

let s = route.stations[0].s;
let v = 0;
let accel = 0;
let targetIdx = 1;
let legStartS = s;
let stars = 0;
let passengers = 0;
const servedSet = new Set<number>();
let servedAtStation = -1;
let hornedThisLeg = false;
let lightsUsedThisLeg = false;
let approachSpeed = 99;
let tutorialStep = -1; // -1 done, 0..3 active
let tutorialIdleT = 0;
let clicketyAcc = 0;
let toastAt = -10;
let elapsed = 0;
let coachKey = "";

function wrapSigned(d: number): number {
  const L = route.length;
  let w = ((d % L) + L) % L;
  if (w > L / 2) w -= L;
  return w;
}

function stationErr(idx: number): number {
  return wrapSigned(s - route.stations[idx].s);
}

function inZone(idx: number): boolean {
  return Math.abs(stationErr(idx)) <= 40;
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

function doorsAvailable(): { ok: boolean; idx: number } {
  const idx = nearestStationIdx();
  return { ok: v < 0.35 && inZone(idx), idx };
}

function toast(text: string): void {
  if (elapsed - toastAt < 1.2) return;
  toastAt = elapsed;
  hud.toast(text);
}

const startParam = new URLSearchParams(location.search).get("s");
const startRaw = startParam !== null ? Number(startParam) : NaN;
const startS = Number.isFinite(startRaw) ? route.wrap(startRaw < 2 ? startRaw * route.length : startRaw) : route.stations[0].s;
if (startParam !== null) s = startS;

function resetRide(): void {
  s = startS;
  v = 0;
  accel = 0;
  {
    let bd = Infinity;
    route.stations.forEach((stn, i) => {
      const d = route.distAhead(s, stn.s);
      if (d > 5 && d < bd) { bd = d; targetIdx = i; }
    });
  }
  legStartS = s;
  stars = 0;
  passengers = 0;
  servedSet.clear();
  servedAtStation = -1;
  hornedThisLeg = false;
  lightsUsedThisLeg = false;
  approachSpeed = 99;
  doorsOpen = false;
  lightsOn = false;
  hud.resetLevers();
  hud.setLightsOn(false);
  hud.setDoors(false, false, false);
  hud.setStars(0);
  hud.setPassengers(0);
  hud.showWin(false, 0, 0);
  hud.showPause(false);
  tutorialStep = mode === "timetable" && startS === route.stations[0].s ? 0 : -1;
  tutorialIdleT = 0;
  coachKey = "";
  world.resetStations();
  train.pose(s);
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
    if (scenery.crossingAheadDist(s) < 120) {
      hornedThisLeg = true;
      if (scenery.waveAtCrossingNear(s)) toast("Honk! The waiting cars waved back!");
    }
  }
  if (!down && was) audio.hornStop();
  hud.setHornActive(down);
}

function toggleLights(): void {
  lightsOn = !lightsOn;
  hud.setLightsOn(lightsOn);
  if (lightsOn && route.inTunnel(s)) lightsUsedThisLeg = true;
  audio.ensure();
}

function toggleDoors(): void {
  if (doorsOpen) {
    doorsOpen = false;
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

function serveAt(idx: number): void {
  if (servedAtStation === idx) return;
  servedAtStation = idx;
  const gentle = approachSpeed < 9;
  const contextual = hornedThisLeg || lightsUsedThisLeg;
  const got = blood.stars(gentle, contextual);
  stars += got;
  const counts = world.serveStation(idx);
  passengers += counts.boarded;
  servedSet.add(idx);
  hud.setStars(stars);
  hud.setPassengers(passengers);
  audio.celebrate();
  toast(`${route.stations[idx].name}! ★ +${got} — ${counts.boarded} passengers aboard!`);
  if (tutorialStep === 3) tutorialStep = -1;
}

function advanceTarget(fromIdx: number): void {
  targetIdx = (fromIdx + 1) % route.stations.length;
  legStartS = s;
  hornedThisLeg = false;
  lightsUsedThisLeg = false;
  approachSpeed = 99;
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
  hud.setRainOn(rainOn);
  world.setWet(rainOn);
  audio.setRain(rainOn);
}

function resetToLastStation(): void {
  const idx = servedSet.size ? [...servedSet][servedSet.size - 1] : 0;
  s = route.stations[idx].s;
  v = 0;
  doorsOpen = false;
  servedAtStation = -1;
  hud.resetLevers();
  hud.setDoors(false, false, false);
  advanceTarget(idx);
  toast(`Back at ${route.stations[idx].name}. Off you go!`);
}

let lastNotchPower = 0;
let lastNotchBrake = 0;
const hud = new Hud({
  onPlay: (m) => { audio.ensure(); startRide(m); },
  onResume: () => togglePause(),
  onRestart: () => { audio.ensure(); resetRide(); phase = "playing"; hud.showPause(false); },
  onKeepDriving: () => { phase = "playing"; hud.showWin(false, 0, 0); servedSet.clear(); legStartS = s; hornedThisLeg = false; lightsUsedThisLeg = false; approachSpeed = 99; },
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
  onLever: (kind, value) => {
    if (kind === "power" && Math.abs(value - lastNotchPower) > 0.05) { lastNotchPower = value; audio.notch(); }
    if (kind === "brake" && Math.abs(value - lastNotchBrake) > 0.05) { lastNotchBrake = value; audio.notch(); }
  },
});

blood.init(`${import.meta.env.BASE_URL}sim.wasm`).then(() => {
  hud.setCoreLabel(`Simulation core: ${blood.label}`);
});

window.addEventListener("keydown", (e) => {
  audio.ensure();
  if (["Space", "ArrowUp", "ArrowDown", "Enter"].includes(e.code)) e.preventDefault();
  if (e.code === "KeyP" || e.code === "Escape") { if (phase === "playing" || phase === "paused") togglePause(); return; }
  if (phase !== "playing") return;
  switch (e.code) {
    case "ArrowUp": hud.setLeverValue(hud.lever + 0.2); break;
    case "ArrowDown": hud.setLeverValue(hud.lever - 0.2); break;
    case "Space": if (!e.repeat) { hornKey = true; setHorn(true); } break;
    case "KeyL": if (!e.repeat) toggleLights(); break;
    case "Enter": case "KeyD": if (!e.repeat) toggleDoors(); break;
    case "KeyC": if (!e.repeat) { camMode = (camMode + 1) % 3; toast(["Cab view", "Chase view", "Trackside view"][camMode]); } break;
    case "KeyW": if (!e.repeat) toggleRain(); break;
    case "KeyM": if (!e.repeat) { soundOn = !soundOn; audio.setMuted(!soundOn); hud.setSoundOn(soundOn); } break;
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

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const chasePos = new THREE.Vector3();
const tmpLoco = new THREE.Vector3();
const tmpTan = new THREE.Vector3();
const tmpSide = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

function updateCamera(dt: number): void {
  const locoPos = route.posAt(s, tmpLoco);
  const tan = route.tanAt(s, tmpTan);
  if (phase === "title") {
    const a = elapsed * 0.07;
    camera.position.set(locoPos.x + Math.sin(a) * 34, locoPos.y + 9, locoPos.z + Math.cos(a) * 34);
    camera.lookAt(locoPos.x, locoPos.y + 2.5, locoPos.z);
    camera.fov += (52 - camera.fov) * Math.min(1, dt * 3);
    camera.updateProjectionMatrix();
    return;
  }
  const vNorm = Math.min(1, v / 25);
  if (camMode === 0) {
    train.cabWorld(tmpV);
    tmpV.y += Math.sin(elapsed * 7.3) * 0.012 * vNorm;
    tmpV.x += Math.sin(elapsed * 5.1) * 0.008 * vNorm;
    camera.position.copy(tmpV);
    tmpV2.copy(tmpV).addScaledVector(tan, 30);
    tmpV2.y -= 0.15;
    camera.lookAt(tmpV2);
    camera.fov += (63 - camera.fov) * Math.min(1, dt * 5);
  } else if (camMode === 1) {
    const side = route.sideAt(s, tmpSide);
    // Offset to the non-platform side: platforms sit on +side, so the
    // chase camera would otherwise swing through canopy/buildings.
    tmpV.copy(locoPos).addScaledVector(tan, -27).addScaledVector(side, -6.5);
    tmpV.y += 9.5;
    if (chasePos.lengthSq() === 0) chasePos.copy(tmpV);
    chasePos.lerp(tmpV, 1 - Math.exp(-dt * 3.2));
    camera.position.copy(chasePos);
    tmpV2.copy(locoPos).addScaledVector(tan, 4);
    tmpV2.y += 2.0;
    camera.lookAt(tmpV2);
    camera.fov += (56 + v * 0.35 - camera.fov) * Math.min(1, dt * 3);
  } else {
    const aheadS = s + 58;
    const p = route.posAt(aheadS, tmpA);
    const side = route.sideAt(aheadS, tmpSide);
    // Always the non-platform side (-side): the +side would put the
    // camera inside station buildings/canopies near stations.
    camera.position.set(p.x - side.x * 11, p.y + 5.5, p.z - side.z * 11);
    const mid = route.posAt(s - 30, tmpB);
    camera.lookAt(mid.x, mid.y + 2.2, mid.z);
    camera.fov += (50 - camera.fov) * Math.min(1, dt * 5);
  }
  camera.updateProjectionMatrix();
}

function updateCoach(dt: number): void {
  let text: string | null = null;
  let target: "power" | "brake" | "doors" | "horn" | "lights" | null = null;
  let key = "none";
  const st = route.stations[targetIdx];
  const distT = route.distAhead(s, st.s);
  if (tutorialStep >= 0) {
    tutorialIdleT += dt;
    if (tutorialStep === 0) { text = "Push the lever UP to go!"; target = "power"; key = "t0"; }
    else if (tutorialStep === 1) { text = "Push the lever up again — feel the speed!"; target = "power"; key = "t1"; }
    else if (tutorialStep === 2) { text = "Nearly there — push the lever DOWN (back) to brake gently!"; target = "brake"; key = "t2"; }
    else if (tutorialStep === 3) { text = "You stopped! Open the DOORS — passengers are waiting!"; target = "doors"; key = "t3"; }
  } else if (v > 3 && distT > 2 && distT < (v * v) / (2 * 2.2) * 1.15 + 10 && hud.brake < 0.05) {
    text = "Brake now — your station is ahead!"; target = "brake"; key = "brakenow";
  } else if (lightsOn === false && route.nearTunnelAhead(s, 110)) {
    text = "Tunnel ahead — switch the LIGHTS on!"; target = "lights"; key = "tunnel";
  } else if (!hornedThisLeg && scenery.crossingAheadDist(s) < 150) {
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
  void distT;
}

const simInp = { dt: 0, power: 0, brake: 0, doors: false, grade: 0 };
const simState = { s: 0, v: 0, accel: 0 };
const simOut = { s: 0, v: 0, accel: 0 };

function stepGame(dt: number): void {
  const brakeCmd = stationAssistBrake(hud.brake, v, route.distAhead(s, route.stations[targetIdx].s));
  let remaining = dt;
  while (remaining > 0) {
    const h = Math.min(remaining, 1 / 120);
    remaining -= h;
    let power = hud.power;
    if (tutorialStep === 0 && hud.power > 0.15) { tutorialStep = 1; tutorialIdleT = 0; }
    if (tutorialStep === 1 && v > 6) { tutorialStep = 2; tutorialIdleT = 0; }
    if (tutorialStep === 0) power = Math.min(power, 0.45);
    if (tutorialStep === 1) power = Math.min(power, 0.75);
    simInp.dt = h;
    simInp.power = power;
    simInp.brake = brakeCmd;
    simInp.doors = doorsOpen;
    simInp.grade = route.gradeAt(s);
    simState.s = s; simState.v = v; simState.accel = accel;
    blood.step(simInp, simState, route.length, simOut);
    s = simOut.s;
    v = simOut.v;
    accel = simOut.accel;
  }

  const distT = route.distAhead(s, route.stations[targetIdx].s);
  if (distT < 55) approachSpeed = Math.min(approachSpeed, v);
  if (route.inTunnel(s) && lightsOn) lightsUsedThisLeg = true;

  const near = nearestStationIdx();
  if (tutorialStep === 2 && v < 0.35 && inZone(targetIdx)) { tutorialStep = 3; tutorialIdleT = 0; }
  if (servedAtStation >= 0 && !inZone(servedAtStation) && Math.abs(stationErr(servedAtStation)) > 60) {
    servedAtStation = -1;
  }
  if (mode === "timetable") {
    const err = stationErr(targetIdx);
    if (servedSet.has(targetIdx) && !doorsOpen && err > 45) {
      const done = servedSet.size >= route.stations.length;
      advanceTarget(targetIdx);
      if (done && phase === "playing") {
        phase = "win";
        hud.showWin(true, stars, passengers);
        audio.celebrate();
        setHorn(false);
      }
    } else if (!servedSet.has(targetIdx) && err > 55) {
      toast("Keep going! You'll catch the next station.");
      advanceTarget(targetIdx);
    }
  } else {
    let bd = Infinity;
    route.stations.forEach((stn, i) => {
      const d = route.distAhead(s, stn.s);
      if (d < bd) { bd = d; targetIdx = i; }
    });
    void near;
  }

  clicketyAcc += v * dt;
  if (clicketyAcc > 25 && v > 3) {
    clicketyAcc = 0;
    audio.clickety();
  }
  audio.setDriving(hud.power, v);
  audio.setBraking(brakeCmd, v);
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
    train.pose(s);
    train.update(rawDt, phase === "playing" ? v : 0, hud.power, hud.brake, lightsOn, doorsOpen, rainOn);
    world.update(rawDt, s, targetIdx, !doorsOpen);
    const bell = scenery.update(rawDt, s, rainOn, camera.position);
    if (bell && phase === "playing") audio.bell();
  }

  rainAmt += ((rainOn ? 1 : 0) - rainAmt) * Math.min(1, rawDt * 1.5);
  const dry = world.tunnelDark;
  world.sun.intensity = THREE.MathUtils.lerp(3.0, 1.15, rainAmt) * (1 - dry * 0.88);
  world.hemi.intensity = THREE.MathUtils.lerp(0.25, 0.22, rainAmt) * (1 - dry * 0.72);
  scene.environmentIntensity = 0.45 * (1 - dry * 0.85);
  (scene.fog as THREE.FogExp2).density = THREE.MathUtils.lerp(0.00065, 0.0019, rainAmt);
  world.rainSky.value = rainAmt;

  updateCamera(rawDt);

  const kmh = v * 3.6;
  hud.setSpeed(kmh);
  const st = route.stations[targetIdx];
  const legLen = Math.max(1, route.distAhead(legStartS, st.s));
  const distNow = route.distAhead(s, st.s);
  const progress = mode === "free" ? 1 - Math.min(1, distNow / 500) : 1 - Math.min(1, distNow / legLen);
  const av = doorsAvailable();
  hud.setStation(st.name, progress, distNow, inZone(targetIdx), mode);
  hud.setDoors(doorsOpen, tutorialStep === 3 || (av.ok && servedAtStation !== av.idx), !av.ok && !doorsOpen);
  hud.setRainGlass(rainOn && camMode === 0 && phase !== "title");

  // The cab interior is only visible from the cab or from ahead of the
  // loco (through the windshield); hide it in chase/behind views.
  let cabVis = camMode === 0;
  if (!cabVis) {
    route.posAt(s, tmpLoco);
    route.tanAt(s, tmpTan);
    cabVis = (camera.position.x - tmpLoco.x) * tmpTan.x + (camera.position.z - tmpLoco.z) * tmpTan.z > 0;
  }
  train.setCabVisible(cabVis);

  // The shadow camera is snapped to the train and the world is static, so
  // the shadow map only needs re-rendering while something inside it moves.
  shadowDirtyNow = shadowDirtyNow
    || (phase !== "paused" && (v > 0.005 || train.doorsMoving || world.passengersAnimating || scenery.nearbyMotion(s)))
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

(window as unknown as { __trainGame?: unknown }).__trainGame = { renderer, scene, camera };
(window as unknown as { __trainAudio?: unknown }).__trainAudio = audio;
train.pose(s);
updateCamera(0.016);
animate();
