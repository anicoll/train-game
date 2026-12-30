import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { trainDecalTexture, dashTexture, awsTexture, cctvTexture, glowTexture } from "./textures";
import { route } from "./track";
import type { TrainLoc } from "./track";
import { BRAKE_DECEL } from "./sim";

const LEN = 20.2;
const HALF = LEN / 2;
const DOOR_Z = 5.4;
const WIN_Z = [-8.7, -7.0, -3.9, -2.2, -0.5, 1.2, 2.9, 7.0, 8.7];
const RING: Array<[number, number]> = [
  [0, 4.06], [0.55, 4.02], [1.05, 3.85], [1.32, 3.45], [1.41, 2.65], [1.41, 1.55],
  [1.35, 1.15], [1.25, 0.6], [0, 0.55], [-1.25, 0.6], [-1.35, 1.15], [-1.41, 1.55],
  [-1.41, 2.65], [-1.32, 3.45], [-1.05, 3.85], [-0.55, 4.02],
];

function paintMat(color: number, rough = 0.42): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color, roughness: rough, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.3, envMapIntensity: 0.9,
  });
}
function std(color: number, rough = 0.6, metal = 0.2): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}

interface Station { z: number; w: number; top: number }

function loftGeometry(taperFront: boolean, taperRear: boolean): THREE.BufferGeometry {
  const stations: Station[] = [];
  if (taperRear) stations.push({ z: -HALF, w: 0.92, top: 3.7 }, { z: -9.3, w: 0.97, top: 3.92 }, { z: -8.3, w: 1, top: 4.02 });
  else stations.push({ z: -HALF, w: 1, top: 4.06 });
  stations.push({ z: -4, w: 1, top: 4.06 }, { z: 4, w: 1, top: 4.06 });
  if (taperFront) stations.push({ z: 8.3, w: 1, top: 4.02 }, { z: 9.3, w: 0.97, top: 3.92 }, { z: HALF, w: 0.92, top: 3.7 });
  else stations.push({ z: HALF, w: 1, top: 4.06 });
  const N = RING.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const st of stations) {
    const sy = (st.top - 0.55) / (4.06 - 0.55);
    for (let j = 0; j < N; j++) {
      const [x, y] = RING[j];
      pos.push(x * st.w, 0.55 + (y - 0.55) * sy, st.z);
      uv.push(j / N, (st.z + HALF) / LEN);
    }
  }
  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < N; j++) {
      const j2 = (j + 1) % N;
      const a = i * N + j;
      const b = i * N + j2;
      const c = (i + 1) * N + j;
      const d = (i + 1) * N + j2;
      idx.push(a, c, b, b, c, d);
    }
  }
  const capFront = pos.length / 3;
  const last = stations[stations.length - 1];
  pos.push(0, (last.top + 0.55) / 2, last.z);
  uv.push(0.5, 1);
  const baseF = (stations.length - 1) * N;
  for (let j = 0; j < N; j++) {
    const j2 = (j + 1) % N;
    idx.push(baseF + j2, baseF + j, capFront);
  }
  const capRear = pos.length / 3;
  const first = stations[0];
  pos.push(0, (first.top + 0.55) / 2, first.z);
  uv.push(0.5, 0);
  for (let j = 0; j < N; j++) {
    const j2 = (j + 1) % N;
    idx.push(j, j2, capRear);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function mergedMesh(parts: THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(mergeGeometries(parts)!, material);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}
function cyl(rt: number, rb: number, h: number, seg: number, x: number, y: number, z: number, axisZ = false): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (axisZ) g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function xformGeo(geo: THREE.BufferGeometry, px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1),
  );
  geo.applyMatrix4(m);
  return geo;
}

// Depot liveries (Phase 3d, #36): preset palettes applied to the
// train's existing materials only — no new geometry or draw calls.
// Material ownership map (verified in this file):
// - `paint` (Train field): ONE shared MeshPhysicalMaterial instance
//   used by every car's body loft, doors and cab header.
// - `roofMat` (Train field): ONE shared material for the roof pods
//   merged into each car.
// - Accent cab-front panels: buildDrivingFront creates a fresh
//   material per call (front car + rear car = 2 clones); both are
//   tracked in accentMats and recoloured together.
// - Side decals: buildCar creates one decal material per car (4),
//   each mapped from trainDecalTexture(). All four now share ONE
//   texture regenerated from the palette (the old per-car textures
//   were identical draws); the decal meshes/materials stay as they
//   were, so draw calls do not change.
// Palette 0 is today's look exactly: body 0x14555a, cab panel
// 0xd9a441, roof 0x9aa3a1, and decalStripe 0xe8b33a (the thin gold
// line baked into the decal canvas, distinct from the cab panel).
export interface LiveryPalette {
  name: string;
  body: number;
  accent: number;
  roof: number;
  decalStripe?: number;
}

export const LIVERIES: LiveryPalette[] = [
  { name: "Classic Teal", body: 0x14555a, accent: 0xd9a441, roof: 0x9aa3a1, decalStripe: 0xe8b33a },
  { name: "Violet", body: 0x7430a3, accent: 0xf2c14e, roof: 0xd8d3c8 },
  { name: "Crimson", body: 0xa12723, accent: 0xe8e2d2, roof: 0x8f9296 },
  { name: "Sunset Orange", body: 0xc75f1f, accent: 0xf5e6c8, roof: 0xe0d6c4 },
  { name: "Racing Green", body: 0x1f6b3a, accent: 0xd9a441, roof: 0xb9b3a4 },
];

function cssHex(n: number): string {
  return "#" + n.toString(16).padStart(6, "0");
}

export class Train {
  group = new THREE.Group();
  vehicles: THREE.Group[] = [];
  offsets = [0, -21, -42, -63];
  cabAnchor = new THREE.Object3D();
  doorOpenAmt = 0;
  cabGroup: THREE.Group | null = null;
  cabVisible = true;
  private doorTarget = 0;
  private envTex: THREE.Texture | null;
  private axles: THREE.Group[] = [];
  private doors: Array<{ mesh: THREE.Mesh; home: THREE.Vector3 }> = [];
  private headlight!: THREE.SpotLight;
  private cabLight: THREE.PointLight | null = null;
  private cabDomeMat: THREE.MeshStandardMaterial | null = null;
  private cone!: THREE.Mesh;
  private headGlow!: THREE.Sprite;
  private powerLever!: THREE.Group;
  private brakeLever!: THREE.Group;
  private speedNeedle!: THREE.Group;
  private powerNeedle!: THREE.Group;
  private brakeNeedle!: THREE.Group;
  private wipers: THREE.Group[] = [];
  private screenCanvas: HTMLCanvasElement;
  private screenCtx: CanvasRenderingContext2D;
  private screenTex: THREE.CanvasTexture;
  private screenTimer = 0;
  private time = 0;
  private brakeShake = 0;
  private _poseP = new THREE.Vector3();
  private _poseT = new THREE.Vector3();
  private paint = paintMat(0x14555a);
  private roofMat = std(0x9aa3a1, 0.62, 0.15);
  liveryIndex = 0;
  private accentMats: THREE.MeshStandardMaterial[] = [];
  private decalMats: THREE.MeshStandardMaterial[] = [];
  private decalTex: THREE.Texture | null = null;
  private darkMetal = std(0x24282e, 0.7, 0.55);
  private underMat = std(0x23262b, 0.85, 0.3);
  private rubber = std(0x15171a, 0.95, 0);
  private crates: THREE.Mesh | null = null;

  setCrates(on: boolean): void {
    if (this.crates) this.crates.visible = on;
  }

  constructor(envTex?: THREE.Texture | null) {
    this.envTex = envTex ?? null;
    const sc = document.createElement("canvas");
    sc.width = 256; sc.height = 192;
    this.screenCanvas = sc;
    this.screenCtx = sc.getContext("2d")!;
    this.screenTex = new THREE.CanvasTexture(sc);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.group.name = "train";
    this.drawScreen(0, 0, 0);
  }

  private sharedDecalTexture(): THREE.Texture {
    if (!this.decalTex) {
      const p = LIVERIES[this.liveryIndex];
      this.decalTex = trainDecalTexture(cssHex(p.body), cssHex(p.decalStripe ?? p.accent));
    }
    return this.decalTex;
  }

  // Apply a depot livery palette to the existing shared/cloned
  // materials (see the ownership map above LiveryPalette). Safe to
  // call before build() (decal material list is still empty; the
  // regenerated texture is picked up by buildCar) or after it.
  applyLivery(index: number): LiveryPalette {
    const i = Math.min(LIVERIES.length - 1, Math.max(0, Math.floor(index) || 0));
    this.liveryIndex = i;
    const p = LIVERIES[i];
    this.paint.color.setHex(p.body);
    this.roofMat.color.setHex(p.roof);
    for (const m of this.accentMats) m.color.setHex(p.accent);
    const old = this.decalTex;
    this.decalTex = trainDecalTexture(cssHex(p.body), cssHex(p.decalStripe ?? p.accent));
    for (const m of this.decalMats) {
      m.map = this.decalTex;
      m.needsUpdate = true;
    }
    old?.dispose();
    return p;
  }

  // Chunked build: yields between cars so init stays responsive.
  async build(yieldFrame: () => Promise<void>): Promise<void> {
    const specs: Array<[number, boolean, boolean]> = [
      [0, true, false], [1, false, false], [2, false, false], [3, false, true],
    ];
    for (const [idx, frontCab, rearCab] of specs) {
      const car = this.buildCar(idx, frontCab, rearCab);
      this.vehicles.push(car);
      this.group.add(car);
      await yieldFrame();
    }
  }

  private glassMat(): THREE.MeshPhysicalMaterial {
    return new THREE.MeshPhysicalMaterial({
      color: 0x7e9db3, transparent: true, opacity: 0.32, roughness: 0.04, metalness: 0,
      depthWrite: false, envMap: this.envTex ?? undefined, envMapIntensity: 1.6,
    });
  }

  private windowGlassMat(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: 0x10191f, roughness: 0.08, metalness: 0.1,
      envMap: this.envTex ?? undefined, envMapIntensity: 1.8,
    });
  }

  private buildBogie(zc: number): THREE.Group {
    const g = new THREE.Group();
    const parts: THREE.BufferGeometry[] = [];
    for (const sx of [-1.02, 1.02]) {
      parts.push(box(0.16, 0.42, 3.3, sx, 0.58, zc));
      for (const az of [-1.3, 1.3]) {
        parts.push(box(0.3, 0.36, 0.52, sx, 0.46, zc + az));
        parts.push(cyl(0.1, 0.12, 0.32, 8, sx * 0.85, 0.98, zc + az));
      }
    }
    parts.push(box(2.0, 0.3, 0.85, 0, 0.88, zc));
    g.add(mergedMesh(parts, this.darkMetal));
    for (const az of [-1.3, 1.3]) {
      const axle = new THREE.Group();
      axle.position.set(0, 0.44, zc + az);
      const wheelMat = std(0x2e3238, 0.45, 0.85);
      const discMat = std(0x6b7178, 0.35, 0.9);
      const wparts: THREE.BufferGeometry[] = [];
      for (const sx of [-0.75, 0.75]) {
        const wg = new THREE.CylinderGeometry(0.44, 0.44, 0.12, 24);
        wg.rotateZ(Math.PI / 2);
        wg.translate(sx, 0, 0);
        wparts.push(wg);
        const fg = new THREE.CylinderGeometry(0.475, 0.475, 0.05, 24);
        fg.rotateZ(Math.PI / 2);
        fg.translate(sx > 0 ? sx - 0.08 : sx + 0.08, 0, 0);
        wparts.push(fg);
        const dg = new THREE.CylinderGeometry(0.26, 0.26, 0.05, 20);
        dg.rotateZ(Math.PI / 2);
        dg.translate(sx > 0 ? sx - 0.14 : sx + 0.14, 0, 0);
        wparts.push(dg);
      }
      const bar = new THREE.CylinderGeometry(0.07, 0.07, 1.5, 10);
      bar.rotateZ(Math.PI / 2);
      wparts.push(bar);
      const wheels = mergedMesh(wparts, wheelMat);
      wheels.castShadow = false;
      axle.add(wheels);
      void discMat;
      g.add(axle);
      this.axles.push(axle);
    }
    return g;
  }

  private buildUnderframe(): THREE.Mesh {
    const parts: THREE.BufferGeometry[] = [];
    parts.push(box(1.7, 0.55, 3.2, 0, 0.8, -4.2));
    parts.push(box(1.85, 0.62, 4.4, 0, 0.82, 3.6));
    for (let i = 0; i < 7; i++) parts.push(box(1.95, 0.05, 0.18, 0, 1.08, 2.0 + i * 0.5));
    parts.push(cyl(0.3, 0.3, 2.4, 14, -0.85, 0.75, -1.2, true));
    parts.push(cyl(0.3, 0.3, 2.4, 14, 0.85, 0.75, 0.8, true));
    parts.push(box(2.3, 0.28, 17, 0, 1.06, 0));
    return mergedMesh(parts, this.underMat);
  }

  private buildCar(index: number, frontCab: boolean, rearCab: boolean): THREE.Group {
    const car = new THREE.Group();
    car.name = "car" + index;
    const body = new THREE.Mesh(loftGeometry(frontCab, rearCab), this.paint);
    body.castShadow = true;
    body.receiveShadow = true;
    car.add(body);
    car.add(this.buildBogie(-6.8));
    car.add(this.buildBogie(6.8));
    car.add(this.buildUnderframe());
    const decalMat = new THREE.MeshStandardMaterial({
      map: this.sharedDecalTexture(), transparent: true, roughness: 0.42, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -1,
    });
    this.decalMats.push(decalMat);
    const decalParts: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      decalParts.push(xformGeo(new THREE.PlaneGeometry(LEN - 0.3, 3.4), side * 1.425, 2.3, 0, 0, side > 0 ? Math.PI / 2 : -Math.PI / 2, 0));
    }
    const decal = new THREE.Mesh(mergeGeometries(decalParts)!, decalMat);
    decal.renderOrder = 1;
    car.add(decal);
    const winParts: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      for (const z of WIN_Z) {
        if (frontCab && z > 5.5) continue;
        if (rearCab && z < -5.5) continue;
        const wg = new THREE.BoxGeometry(0.05, 0.85, 1.55);
        wg.translate(side * 1.415, 2.72, z);
        winParts.push(wg);
      }
    }
    const windows = mergedMesh(winParts, this.windowGlassMat());
    windows.castShadow = false;
    car.add(windows);
    const darkParts: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      for (const dz of [-DOOR_Z, DOOR_Z]) {
        darkParts.push(xformGeo(new THREE.PlaneGeometry(1.3, 1.95), side * 1.4, 2.02, dz, 0, side > 0 ? Math.PI / 2 : -Math.PI / 2, 0));
        const door = new THREE.Mesh(new RoundedBoxGeometry(0.07, 1.95, 1.3, 2, 0.02), this.paint);
        door.position.set(side * 1.44, 2.02, dz);
        door.castShadow = true;
        const dwin = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.7), this.windowGlassMat());
        dwin.position.set(side * 0.045, 0.32, 0);
        dwin.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        door.add(dwin);
        car.add(door);
        this.doors.push({ mesh: door, home: door.position.clone() });
      }
    }
    car.add(new THREE.Mesh(mergeGeometries(darkParts)!, new THREE.MeshStandardMaterial({ color: 0x171310, roughness: 0.95 })));
    const podParts: THREE.BufferGeometry[] = [];
    const grilleParts: THREE.BufferGeometry[] = [];
    for (const pz of [-3.6, 3.6]) {
      podParts.push(xformGeo(new RoundedBoxGeometry(1.9, 0.34, 4.2, 2, 0.08), 0, 4.1, pz));
      grilleParts.push(xformGeo(new THREE.BoxGeometry(1.5, 0.05, 3.4), 0, 4.28, pz));
    }
    car.add(mergedMesh(podParts, this.roofMat));
    car.add(new THREE.Mesh(mergeGeometries(grilleParts)!, this.darkMetal));
    if (index === 1) {
      const pan = new THREE.Group();
      const armMat = std(0x3a3f46, 0.5, 0.7);
      const panParts: THREE.BufferGeometry[] = [new THREE.BoxGeometry(1.7, 0.12, 2.2)];
      for (const sx of [-0.65, 0.65]) {
        panParts.push(xformGeo(new THREE.CylinderGeometry(0.04, 0.04, 1.5, 8), sx, 0.62, 0.25, 0.6, 0, 0));
      }
      panParts.push(xformGeo(new THREE.BoxGeometry(1.9, 0.08, 0.65), 0, 1.22, 0.65));
      const panMesh = new THREE.Mesh(mergeGeometries(panParts)!, armMat);
      panMesh.castShadow = true;
      pan.add(panMesh);
      pan.position.set(0, 4.32, -2);
      pan.scale.set(1, 0.44, 1); // low-profile: clears tunnel bore, ribs and wall lamps
      car.add(pan);
    }
    if (index === 3) {
      // Freeroam job crates on the last carriage roof (between the
      // pods, top ~4.66 m clears the bore like the pantograph);
      // ONE merged mesh, shared wood material, hidden unless loaded.
      const parts: THREE.BufferGeometry[] = [];
      parts.push(box(1.7, 0.3, 1.3, 0, 4.21, -0.68), box(1.7, 0.3, 1.3, 0, 4.21, 0.68), box(1.7, 0.3, 2.6, 0, 4.51, 0));
      this.crates = mergedMesh(parts, std(0x8a6a48, 0.9, 0));
      this.crates.visible = false;
      car.add(this.crates);
    }
    if (index !== 3) {
      const ringParts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 3; i++) {
        const rg = new THREE.CylinderGeometry(1.02, 1.02, 0.22, 20, 1, true);
        rg.scale(1.25, 1.5, 1);
        rg.rotateX(Math.PI / 2);
        rg.translate(0, 2.35, -HALF - 0.18 - i * 0.26);
        ringParts.push(rg);
      }
      car.add(new THREE.Mesh(mergeGeometries(ringParts)!, new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.95, side: THREE.DoubleSide })));
    }
    if (frontCab) this.buildDrivingFront(car, 1);
    if (rearCab) this.buildDrivingFront(car, -1);
    return car;
  }

  private buildDrivingFront(car: THREE.Group, dir: 1 | -1): void {
    const isFront = dir === 1;
    const g = new THREE.Group();
    const yellow = new THREE.MeshStandardMaterial({ color: LIVERIES[this.liveryIndex].accent, roughness: 0.5, metalness: 0 });
    this.accentMats.push(yellow);
    const panel = new THREE.Mesh(new RoundedBoxGeometry(2.25, 1.2, 0.14, 2, 0.04), yellow);
    panel.position.set(0, 1.62, dir * (HALF - 0.06));
    panel.rotation.y = isFront ? 0 : Math.PI;
    panel.rotation.x = isFront ? -0.1 : 0.1;
    panel.castShadow = true;
    g.add(panel);
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.6, 0.12), this.darkMetal);
    skirt.position.set(0, 0.75, dir * (HALF - 0.1));
    g.add(skirt);
    const header = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.34, 0.3), this.paint);
    header.position.set(0, 3.55, dir * (HALF - 0.02));
    g.add(header);
    const pillarParts: THREE.BufferGeometry[] = [];
    for (const px of [-1.12, 0, 1.12]) {
      pillarParts.push(xformGeo(new THREE.BoxGeometry(0.09, 1.3, 0.16), px, 2.82, dir * (HALF + 0.03), dir * -0.32, 0, 0));
    }
    g.add(new THREE.Mesh(mergeGeometries(pillarParts)!, this.darkMetal));
    const glass = this.glassMat();
    const paneParts: THREE.BufferGeometry[] = [];
    for (const gx of [-0.57, 0.57]) {
      paneParts.push(xformGeo(new THREE.PlaneGeometry(1.02, 1.26), gx, 2.85, dir * (HALF + 0.06), dir * -0.32, isFront ? 0 : Math.PI, 0));
    }
    const panes = new THREE.Mesh(mergeGeometries(paneParts)!, glass);
    panes.renderOrder = 5;
    g.add(panes);
    if (!isFront) {
      const backDark = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.3), std(0x14181d, 0.9, 0));
      backDark.position.set(0, 2.85, dir * (HALF - 0.55));
      backDark.rotation.y = Math.PI;
      g.add(backDark);
    }
    const headcode = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.3), std(0x10151a, 0.4, 0.2));
    headcode.position.set(0, 3.62, dir * (HALF + 0.16));
    if (!isFront) headcode.rotation.y = Math.PI;
    g.add(headcode);
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff2cf, roughness: 0.3,
      emissive: isFront ? 0x000000 : 0xff2a1a, emissiveIntensity: isFront ? 0 : 0.9,
    });
    const lampParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.82, 0.82]) {
      lampParts.push(xformGeo(new THREE.CylinderGeometry(0.15, 0.17, 0.16, 16), sx, 1.98, dir * (HALF + 0.02), Math.PI / 2, 0, 0));
    }
    g.add(new THREE.Mesh(mergeGeometries(lampParts)!, lampMat));
    car.add(g);
    if (isFront) {
      this.headlight = new THREE.SpotLight(0xffe2a8, 0, 140, 0.42, 0.55, 1.4);
      this.headlight.position.set(0, 2.1, HALF + 0.3);
      const tgt = new THREE.Object3D();
      tgt.position.set(0, 0.8, HALF + 40);
      car.add(tgt);
      this.headlight.target = tgt;
      car.add(this.headlight);
      const coneGeo = new THREE.ConeGeometry(4.2, 34, 24, 1, true);
      coneGeo.translate(0, -17, 0);
      coneGeo.rotateX(-Math.PI / 2);
      this.cone = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({
        color: 0xffdf9e, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      this.cone.position.set(0, 2.05, HALF + 0.4);
      car.add(this.cone);
      const glowTex = glowTexture();
      this.headGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xffe6b0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      this.headGlow.scale.setScalar(3.2);
      this.headGlow.position.set(0, 1.95, HALF + 0.35);
      car.add(this.headGlow);
      this.buildCab(car);
    }
  }

  private lever(color: number): THREE.Group {
    const g = new THREE.Group();
    const gaiter = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.17, 0.2, 10), this.rubber);
    gaiter.position.y = 0.08;
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.042, 0.52, 10), std(0xb9c0c7, 0.35, 0.7));
    stick.position.y = 0.32;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 12), std(color, 0.4, 0.1));
    knob.position.y = 0.6;
    knob.castShadow = true;
    g.add(gaiter, stick, knob);
    return g;
  }

  private needle(x: number, y: number, z: number, len = 0.3): THREE.Group {
    const g = new THREE.Group();
    const n = new THREE.Mesh(new THREE.BoxGeometry(0.028, len, 0.012), std(0xff5040, 0.4, 0.1));
    n.position.y = len / 2 - 0.04;
    g.add(n);
    g.position.set(x, y, z);
    return g;
  }

  private drawScreen(kmh: number, power: number, brake: number): void {
    const g = this.screenCtx;
    g.fillStyle = "#0d1620";
    g.fillRect(0, 0, 256, 192);
    g.strokeStyle = "rgba(140,190,230,0.35)";
    g.strokeRect(6, 6, 244, 180);
    g.fillStyle = "#e8f4ff";
    g.font = "900 72px system-ui";
    g.textAlign = "center";
    g.fillText(String(Math.round(kmh)), 128, 92);
    g.font = "700 17px system-ui";
    g.fillStyle = "#9fd8ff";
    g.fillText("km/h", 128, 118);
    g.fillStyle = "rgba(255,255,255,0.18)";
    g.fillRect(24, 134, 208, 14);
    g.fillStyle = "#57c46a";
    g.fillRect(24, 134, 208 * Math.min(1, power), 14);
    g.fillStyle = "#e0655a";
    g.fillRect(24, 156, 208 * Math.min(1, brake), 14);
    g.font = "700 14px system-ui";
    g.fillStyle = "#ffd166";
    g.fillText("TARGET 70", 128, 184);
    this.screenTex.needsUpdate = true;
    void this.screenCanvas;
  }

  private buildCab(car: THREE.Group): void {
    const cab = new THREE.Group();
    cab.name = "cabInterior";
    car.add(cab);
    this.cabGroup = cab;
    const deskMat = std(0x2b3036, 0.85, 0.05);
    const wallMat = std(0x707c88, 0.7, 0.25);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.12, 4.4), std(0x2a2e33, 0.9, 0.1));
    floor.position.set(0, 1.18, HALF - 2.3);
    cab.add(floor);
    this.cabDomeMat = new THREE.MeshStandardMaterial({ color: 0x3a352c, emissive: 0xffdfae, emissiveIntensity: 0, roughness: 0.6 });
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.09, 16), this.cabDomeMat);
    dome.position.set(0, 3.42, HALF - 2.3);
    cab.add(dome);
    this.cabLight = new THREE.PointLight(0xffdfae, 0, 4, 1.8);
    this.cabLight.position.set(0, 3.25, HALF - 2.3);
    cab.add(this.cabLight);
    const sideGlass = this.glassMat();
    for (const sx of [-1.36, 1.36]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.85, 4.0), wallMat);
      wall.position.set(sx, 1.62, HALF - 2.2);
      cab.add(wall);
      void sideGlass; // open droplight window: no glazing (driver sees platform)
    }
    const desk = new THREE.Mesh(new RoundedBoxGeometry(2.5, 0.95, 0.65, 2, 0.04), deskMat);
    desk.position.set(0, 1.68, HALF - 1.35);
    cab.add(desk);
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.07, 1.0), deskMat);
    shelf.position.set(0, 2.18, HALF - 1.5);
    shelf.rotation.x = 0.18;
    cab.add(shelf);
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(2.35, 0.62),
      new THREE.MeshStandardMaterial({ map: dashTexture(), roughness: 0.55 }),
    );
    face.position.set(0, 1.86, HALF - 1.69);
    face.rotation.y = Math.PI;
    cab.add(face);
    this.speedNeedle = this.needle(-0.66, 1.92, HALF - 1.71);
    this.powerNeedle = this.needle(0.02, 1.92, HALF - 1.71);
    this.brakeNeedle = this.needle(0.7, 1.92, HALF - 1.71);
    cab.add(this.speedNeedle, this.powerNeedle, this.brakeNeedle);
    const tft = new THREE.Mesh(
      new THREE.PlaneGeometry(0.52, 0.4),
      new THREE.MeshStandardMaterial({ map: this.screenTex, emissive: 0xffffff, emissiveMap: this.screenTex, emissiveIntensity: 0.75, roughness: 0.4 }),
    );
    tft.position.set(0.3, 2.32, HALF - 1.42);
    tft.rotation.order = "YXZ";
    tft.rotation.y = Math.PI;
    tft.rotation.x = 0.32;
    cab.add(tft);
    const speedo = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 24), deskMat);
    speedo.rotation.x = Math.PI / 2;
    speedo.position.set(-0.38, 2.3, HALF - 1.45);
    cab.add(speedo);
    const aws = new THREE.Mesh(
      new THREE.CircleGeometry(0.062, 24),
      new THREE.MeshStandardMaterial({ map: awsTexture(), emissive: 0xffffff, emissiveMap: awsTexture(), emissiveIntensity: 0.35, roughness: 0.5 }),
    );
    aws.position.set(0.82, 2.34, HALF - 1.44);
    aws.rotation.y = Math.PI;
    cab.add(aws);
    const awsBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 12), std(0xf2c418, 0.4, 0.1));
    awsBtn.rotation.x = Math.PI / 2;
    awsBtn.position.set(0.82, 2.2, HALF - 1.44);
    cab.add(awsBtn);
    const tpws = new THREE.Mesh(
      new THREE.CircleGeometry(0.028, 16),
      new THREE.MeshStandardMaterial({ color: 0x1d5c2a, emissive: 0x2aff66, emissiveIntensity: 1.4 }),
    );
    tpws.position.set(0.82, 2.48, HALF - 1.44);
    tpws.rotation.y = Math.PI;
    cab.add(tpws);
    this.brakeLever = this.lever(0xd94f3d);
    this.brakeLever.position.set(-0.55, 1.5, HALF - 1.85);
    this.powerLever = this.lever(0x3fae4a);
    this.powerLever.position.set(0.55, 1.5, HALF - 1.85);
    cab.add(this.brakeLever, this.powerLever);
    const hornBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.035, 16), std(0xc22e22, 0.4, 0.1));
    hornBtn.rotation.x = Math.PI / 2 - 0.3;
    hornBtn.position.set(0.88, 2.05, HALF - 1.85);
    cab.add(hornBtn);
    const handset = new THREE.Group();
    const hsBody = new THREE.Mesh(new RoundedBoxGeometry(0.055, 0.23, 0.045, 2, 0.015), std(0x1c1f24, 0.6, 0.2));
    handset.add(hsBody);
    const hsScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.04, 0.07),
      new THREE.MeshStandardMaterial({ color: 0xbfe8c8, emissive: 0x7fe388, emissiveIntensity: 0.8 }),
    );
    hsScreen.position.set(0, 0.05, 0.026);
    handset.add(hsScreen);
    handset.position.set(-1.02, 2.0, HALF - 1.6);
    handset.rotation.z = 0.16;
    cab.add(handset);
    const cctvTex = cctvTexture();
    for (const sx of [-0.95, 0.95]) {
      const scr = new THREE.Mesh(
        new THREE.PlaneGeometry(0.3, 0.19),
        new THREE.MeshStandardMaterial({ map: cctvTex, emissive: 0xffffff, emissiveMap: cctvTex, emissiveIntensity: 0.6, roughness: 0.4 }),
      );
      scr.position.set(sx, 2.3, HALF - 1.5);
      scr.rotation.order = "YXZ";
      scr.rotation.y = Math.PI + (sx > 0 ? -0.3 : 0.3);
      scr.rotation.x = 0.2;
      cab.add(scr);
    }
    const visorMat = new THREE.MeshPhysicalMaterial({ color: 0x2a3238, transparent: true, opacity: 0.38, roughness: 0.15, depthWrite: false });
    for (const sx of [-0.62, 0.62]) {
      const visor = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.42), visorMat);
      visor.position.set(sx, 3.28, HALF - 0.55);
      visor.rotation.x = -0.55;
      visor.renderOrder = 6;
      cab.add(visor);
      const wiper = new THREE.Group();
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.72, 0.018), std(0x1c1f24, 0.6, 0.3));
      blade.position.y = 0.34;
      wiper.add(blade);
      wiper.position.set(sx * 1.1, 2.25, HALF - 0.18);
      wiper.rotation.z = -1.3;
      car.add(wiper);
      this.wipers.push(wiper);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.34, 8), std(0x33383f, 0.5, 0.6));
      stem.rotation.z = Math.PI / 2;
      stem.position.set(sx > 0 ? 1.5 : -1.5, 3.12, HALF - 0.4);
      car.add(stem);
      const mirror = new THREE.Mesh(new THREE.CircleGeometry(0.16, 20), this.windowGlassMat());
      mirror.position.set(sx > 0 ? 1.68 : -1.68, 3.0, HALF - 0.35);
      mirror.rotation.y = sx > 0 ? Math.PI / 2 - 0.4 : -Math.PI / 2 + 0.4;
      car.add(mirror);
    }
    const seatMat = std(0x5a4a3a, 0.9, 0);
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.55, 12), std(0x33383f, 0.6, 0.5));
    pedestal.position.set(0.5, 1.45, HALF - 3.95);
    cab.add(pedestal);
    const cushion = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.15, 0.58, 2, 0.05), seatMat);
    cushion.position.set(0.5, 1.68, HALF - 3.95);
    cab.add(cushion);
    const seatBack = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.92, 0.14, 2, 0.05), seatMat);
    seatBack.position.set(0.5, 2.12, HALF - 4.24);
    seatBack.rotation.x = 0.12;
    cab.add(seatBack);
    const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.5), std(0x33383f, 0.7, 0.3));
    armrest.position.set(0.86, 1.94, HALF - 3.9);
    cab.add(armrest);
    this.cabAnchor.position.set(0.5, 2.78, HALF - 3.45);
    cab.add(this.cabAnchor);
    const cabLight = new THREE.PointLight(0xffe0b8, 2.6, 5.5, 1.8);
    cabLight.position.set(0, 3.3, HALF - 2.2);
    car.add(cabLight);
  }

  private _poseLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };

  pose(loc: TrainLoc): void {
    for (let i = 0; i < this.vehicles.length; i++) {
      const vLoc = route.locAhead(loc, this.offsets[i], this._poseLoc);
      const p = route.posAt(vLoc, this._poseP);
      const t = route.tanAt(vLoc, this._poseT);
      const v = this.vehicles[i];
      v.position.set(p.x, p.y + 0.45, p.z);
      v.rotation.order = "YXZ";
      v.rotation.y = Math.atan2(t.x, t.z);
      v.rotation.x = -Math.asin(THREE.MathUtils.clamp(t.y, -1, 1));
    }
  }

  update(dt: number, v: number, power: number, brake: number, lights: boolean, doorsOpen: boolean, raining = false): void {
    this.time += dt;
    const spin = (v * dt) / 0.44;
    for (const a of this.axles) a.rotation.x += spin;
    const target = doorsOpen ? 1 : 0;
    this.doorTarget = target;
    this.doorOpenAmt += (target - this.doorOpenAmt) * Math.min(1, dt * 6);
    for (const d of this.doors) {
      const side = Math.sign(d.home.x) || 1;
      d.mesh.position.x = d.home.x + side * this.doorOpenAmt * 0.09;
      d.mesh.position.z = d.home.z - this.doorOpenAmt * 1.05;
    }
    // Cab shake from harsh braking: scales with decel overage past the
    // gentle band (1.4 m/s^2), decays smoothly, kept tiny.
    const decel = brake * BRAKE_DECEL;
    const over = Math.max(0, decel - 1.4);
    this.brakeShake = Math.max(over * 0.004, this.brakeShake * Math.exp(-dt * 3));
    if (this.cabGroup) {
      const sh = this.brakeShake;
      this.cabGroup.position.y = Math.sin(this.time * 47) * sh * 0.6;
      this.cabGroup.rotation.z = Math.sin(this.time * 39) * sh;
    }
    if (this.powerLever) this.powerLever.rotation.x = -0.5 + power * 0.9;
    if (this.brakeLever) this.brakeLever.rotation.x = 0.5 - brake * 0.9;
    if (this.speedNeedle) this.speedNeedle.rotation.z = 2.1 - Math.min(1, v / 28) * 4.2;
    if (this.powerNeedle) this.powerNeedle.rotation.z = 2.1 - power * 4.2;
    if (this.brakeNeedle) this.brakeNeedle.rotation.z = 2.1 - brake * 4.2;
    for (const w of this.wipers) {
      w.rotation.z = raining ? Math.sin(this.time * 2.4) * 0.85 - 0.2 : -1.3;
    }
    this.screenTimer += dt;
    if (this.screenTimer > (this.cabVisible ? 0.15 : 1.5)) {
      this.screenTimer = 0;
      this.drawScreen(v * 3.6, power, brake);
    }
    if (this.headlight) {
      this.headlight.intensity = lights ? 320 : 0;
      (this.cone.material as THREE.MeshBasicMaterial).opacity = lights ? 0.09 : 0;
      (this.headGlow.material as THREE.SpriteMaterial).opacity = lights ? 0.95 : 0;
      if (this.cabLight) this.cabLight.intensity = lights ? 1.7 : 0;
      if (this.cabDomeMat) this.cabDomeMat.emissiveIntensity = lights ? 1.6 : 0;
    }
  }

  get doorsMoving(): boolean {
    return Math.abs(this.doorOpenAmt - this.doorTarget) > 0.002;
  }

  setCabVisible(v: boolean): void {
    this.cabVisible = v;
    if (this.cabGroup && this.cabGroup.visible !== v) this.cabGroup.visible = v;
  }

  get trainLength(): number {
    return 84;
  }

  cabWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.cabAnchor.getWorldPosition(out);
  }
}
