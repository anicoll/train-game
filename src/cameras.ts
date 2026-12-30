// Camera rigs: cab (mode 0), chase (1), trackside (2), plus the title
// orbit. Extracted from main.ts so the frame-to-frame camera logic lives
// in one place. Platforms sit on the +side of the track (station local
// -x == route sideAt), so chase/trackside stay on the -side to avoid
// swinging through canopies and station buildings.
import * as THREE from "three";
import { route } from "./track";
import type { TrainLoc } from "./track";

export type CamMode = 0 | 1 | 2;

export interface CameraEnv {
  loc: TrainLoc;
  v: number;
  elapsed: number;
  title: boolean;
  mode: CamMode;
  docked?: boolean;
  dockSide: number;
  cabWorld: (out: THREE.Vector3) => void;
}

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const chasePos = new THREE.Vector3();
const tmpLoco = new THREE.Vector3();
const tmpTan = new THREE.Vector3();
const tmpSide = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const aheadLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };
const behindLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };

export function gameCamera(camera: THREE.PerspectiveCamera, dt: number, env: CameraEnv): void {
  const { loc, v, elapsed } = env;
  const locoPos = route.posAt(loc, tmpLoco);
  const tan = route.tanAt(loc, tmpTan);
  if (env.title) {
    const a = elapsed * 0.07;
    camera.position.set(locoPos.x + Math.sin(a) * 34, locoPos.y + 9, locoPos.z + Math.cos(a) * 34);
    camera.lookAt(locoPos.x, locoPos.y + 2.5, locoPos.z);
    camera.fov += (52 - camera.fov) * Math.min(1, dt * 3);
    camera.updateProjectionMatrix();
    return;
  }
  const vNorm = Math.min(1, v / 25);
  if (env.mode === 0) {
    env.cabWorld(tmpV);
    tmpV.y += Math.sin(elapsed * 7.3) * 0.012 * vNorm;
    tmpV.x += Math.sin(elapsed * 5.1) * 0.008 * vNorm;
    camera.position.copy(tmpV);
    tmpV2.copy(tmpV).addScaledVector(tan, 30);
    tmpV2.y -= 0.15;
    camera.lookAt(tmpV2);
    camera.fov += (63 - camera.fov) * Math.min(1, dt * 5);
  } else if (env.mode === 1) {
    const side = route.sideAt(loc, tmpSide);
    const inBore = route.inTunnel(loc) || route.inTunnel(route.locBehind(loc, 27, behindLoc));
    // Docked at a station (standstill in a zone, doors open): pull
    // back and swing low to the platform side, sighting under the
    // canopy edge so platform and boarding passengers frame the
    // stopped train's doors.
    const dock = env.docked && !inBore;
    tmpV.copy(locoPos).addScaledVector(tan, dock ? -28 : -27).addScaledVector(side, inBore ? -2.2 : dock ? 10 * env.dockSide : -6.5);
    tmpV.y += inBore ? 3.1 : dock ? 4.5 : 9.5;
    if (chasePos.lengthSq() === 0) chasePos.copy(tmpV);
    chasePos.lerp(tmpV, 1 - Math.exp(-dt * 3.2));
    // Inside the bore use the unsmoothed point: the smoothed chase point
    // lags outside the tube (through the hill shell) on entry.
    if (inBore) camera.position.copy(tmpV);
    else camera.position.copy(chasePos);
    tmpV2.copy(locoPos).addScaledVector(tan, dock ? 2 : 4);
    tmpV2.y += 2.0;
    camera.lookAt(tmpV2);
    camera.fov += ((dock ? 64 : 56 + v * 0.35) - camera.fov) * Math.min(1, dt * 3);
  } else {
    const ahead = route.locAhead(loc, 58, aheadLoc);
    const p = route.posAt(ahead, tmpA);
    const side = route.sideAt(ahead, tmpSide);
    if (route.inTunnel(loc) || route.inTunnel(ahead)) {
      camera.position.set(p.x - side.x * 3.4, p.y + 3.3, p.z - side.z * 3.4);
    } else {
      camera.position.set(p.x - side.x * 11, p.y + 5.5, p.z - side.z * 11);
    }
    const mid = route.posAt(route.locBehind(loc, 30, behindLoc), tmpB);
    camera.lookAt(mid.x, mid.y + 2.2, mid.z);
    camera.fov += (50 - camera.fov) * Math.min(1, dt * 5);
  }
  camera.updateProjectionMatrix();
}
