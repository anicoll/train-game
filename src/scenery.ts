import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { route } from "./track";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mulberry32, skylineTexture, cloudTexture, glowTexture, leafTexture, grassBladeTexture, leafCardTexture, crossingMarkingTexture } from "./textures";
import { pbrMaterial } from "./pbr";

const smooth = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function approxGround(x: number, z: number): number {
  const near = route.nearestTrack(x, z);
  let h = 5.5 * Math.sin(x * 0.011 + 1.7) * Math.cos(z * 0.009 + 0.4)
    + 2.4 * Math.sin(x * 0.031) * Math.sin(z * 0.027 + 2.0)
    + 12 * smooth(480, 850, Math.hypot(x, z));
  const tPos = route.posAt((route.tunnel.s0 + route.tunnel.s1) / 2);
  const tTan = route.tanAt((route.tunnel.s0 + route.tunnel.s1) / 2);
  const tSide = route.sideAt((route.tunnel.s0 + route.tunnel.s1) / 2);
  const rx = x - tPos.x;
  const rz = z - tPos.z;
  const along = rx * tTan.x + rz * tTan.z;
  const perp = rx * tSide.x + rz * tSide.z;
  const q = (along / 118) * (along / 118) + (perp / 52) * (perp / 52);
  if (q < 1) h = Math.max(h, tPos.y + 1 + 27 * Math.sqrt(1 - q));
  const inTunnelS = near.s >= route.tunnel.s0 - 12 && near.s <= route.tunnel.s1 + 12;
  if (inTunnelS && q < 1.6) return h;
  const flat = smooth(13, 42, near.d);
  return flat * h + (1 - flat) * (near.y - 0.06);
}

export const WIND_TIME = { value: 0 };

function addWind(mat: THREE.MeshStandardMaterial, strength: number): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WIND_TIME;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        {
          vec4 iPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float wPhase = iPos.x * 0.35 + iPos.z * 0.27;
          float wAmt = smoothstep(0.0, 1.4, transformed.y);
          transformed.x += (sin(uTime * 1.7 + wPhase) + 0.5 * sin(uTime * 3.1 + wPhase * 1.7)) * ${strength} * wAmt;
          transformed.z += cos(uTime * 1.3 + wPhase * 1.3) * ${strength} * 0.6 * wAmt;
        }`);
  };
  mat.customProgramCacheKey = () => "wind" + strength;
}

interface CarRig {
  group: THREE.Group;
  dir: number;
  u: number;
  speed: number;
  slot: number;
  hop: number;
}

interface CrossingRig {
  s: number;
  barriers: THREE.Group[];
  lightMats: THREE.MeshStandardMaterial[];
  cars: CarRig[];
  active: boolean;
  angle: number;
}

export class Scenery {
  group = new THREE.Group();
  rain!: THREE.Points;
  private crossings: CrossingRig[] = [];
  private clouds: THREE.Sprite[] = [];
  private grassTufts: THREE.InstancedMesh | null = null;
  private time = 0;
  private rainPos!: Float32Array;

  constructor() {
    this.buildClouds();
    this.buildTrees();
    this.buildCardTrees();
    this.buildGrassTufts();
    this.buildBoulders();
    this.buildTown();
    this.buildSkyline();
    for (const c of route.crossings) this.buildCrossing(c.s);
    this.buildRain();
  }

  private buildClouds(): void {
    const rnd = mulberry32(7);
    for (let i = 0; i < 22; i++) {
      const tex = cloudTexture(20 + i);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.75, depthWrite: false, fog: false }));
      sp.position.set(-900 + rnd() * 1800, 150 + rnd() * 90, -900 + rnd() * 1800);
      sp.scale.set(180 + rnd() * 180, 60 + rnd() * 50, 1);
      this.clouds.push(sp);
      this.group.add(sp);
    }
  }

  private onRoad(x: number, z: number): boolean {
    for (const c of route.crossings) {
      const p = route.posAt(c.s);
      const side = route.sideAt(c.s);
      const dx = x - p.x;
      const dz = z - p.z;
      const along = dx * side.x + dz * side.z;
      const perp = dx * -side.z + dz * side.x;
      if (Math.abs(along) < 78 && Math.abs(perp) < 7) return true;
    }
    return false;
  }

  private buildTrees(): void {
    const rnd = mulberry32(4242);
    const trunkGeo = new THREE.CylinderGeometry(0.17, 0.3, 2.6, 6);
    trunkGeo.translate(0, 1.3, 0);
    const canopyGeo = (() => {
      const parts: THREE.BufferGeometry[] = [];
      const blob = (r: number, ox: number, oy: number, oz: number, seed: number) => {
        const geo = new THREE.IcosahedronGeometry(r, 1);
        const pp = geo.attributes.position as THREE.BufferAttribute;
        const r2 = mulberry32(seed);
        for (let i = 0; i < pp.count; i++) {
          const vx = pp.getX(i); const vy = pp.getY(i); const vz = pp.getZ(i);
          const len = Math.hypot(vx, vy, vz) || 1;
          const dx = vx / len; const dy = vy / len; const dz = vz / len;
          const f = 0.92 + 0.16 * Math.sin(dx * 12.9 + dy * 7.7 + dz * 9.3 + seed)
            + 0.1 * Math.sin(dx * 23.1 - dz * 17.3 + seed * 2.0);
          pp.setXYZ(i, vx * f, vy * f * 0.85, vz * f);
        }
        void r2;
        geo.translate(ox, oy, oz);
        parts.push(geo);
      };
      blob(1.55, 0, 0.55, 0, 5);
      blob(1.12, 1.05, -0.1, 0.35, 9);
      const merged = mergeVertices(mergeGeometries(parts)!);
      merged.computeVertexNormals();
      return merged;
    })();
    const N = 320;
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.95 }), N);
    const canopyMat = new THREE.MeshStandardMaterial({ map: leafTexture(), roughness: 0.95 });
    addWind(canopyMat, 0.05);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, N);
    canopies.castShadow = false; // far-field blobs: shadow cost outweighs gain
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const col = new THREE.Color();
    let placed = 0;
    let guard = 0;
    while (placed < N && guard++ < N * 30) {
      const x = -780 + rnd() * 1560;
      const z = -780 + rnd() * 1560;
      if (route.distToTrack(x, z) < 15) continue;
      if (this.onRoad(x, z)) continue;
      const gy = approxGround(x, z);
      const sc = 1.0 + rnd() * 1.25;
      e.set(0, rnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy - 0.1, z), q, new THREE.Vector3(sc, sc, sc));
      trunks.setMatrixAt(placed, m4);
      m4.compose(new THREE.Vector3(x, gy + 2.35 * sc, z), q, new THREE.Vector3(sc, sc * (0.9 + rnd() * 0.35), sc));
      canopies.setMatrixAt(placed, m4);
      col.setHSL(0.25 + rnd() * 0.05, 0.28 + rnd() * 0.14, 0.52 + rnd() * 0.24);
      canopies.setColorAt(placed, col);
      placed++;
      if (placed >= 200) break;
    }
    while (placed < N) {
      const sPos = rnd() * route.length;
      const p = route.posAt(sPos);
      const side = route.sideAt(sPos);
      const off = (10 + rnd() * 20) * (rnd() > 0.5 ? 1 : -1);
      const x = p.x + side.x * off;
      const z = p.z + side.z * off;
      if (this.onRoad(x, z)) continue;
      const gy = approxGround(x, z);
      const sc = 1.0 + rnd() * 1.3;
      e.set(0, rnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy - 0.1, z), q, new THREE.Vector3(sc, sc, sc));
      trunks.setMatrixAt(placed, m4);
      m4.compose(new THREE.Vector3(x, gy + 2.35 * sc, z), q, new THREE.Vector3(sc, sc * (0.9 + rnd() * 0.35), sc));
      canopies.setMatrixAt(placed, m4);
      col.setHSL(0.25 + rnd() * 0.05, 0.28 + rnd() * 0.14, 0.52 + rnd() * 0.24);
      canopies.setColorAt(placed, col);
      placed++;
    }
    trunks.count = placed;
    canopies.count = placed;
    this.group.add(trunks, canopies);
    const coneGeo = (() => {
      const tiers: THREE.BufferGeometry[] = [];
      const tier = (r: number, h: number, y: number) => {
        const cg = new THREE.ConeGeometry(r, h, 8);
        cg.translate(0, y, 0);
        tiers.push(cg);
      };
      tier(1.55, 2.6, 1.3);
      tier(1.18, 2.2, 3.0);
      tier(0.78, 1.9, 4.5);
      return mergeGeometries(tiers)!;
    })();
    const coneMat = new THREE.MeshStandardMaterial({ map: leafTexture(), color: 0x8fae86, roughness: 0.95 });
    addWind(coneMat, 0.03);
    const cones = new THREE.InstancedMesh(coneGeo, coneMat, 170);
    cones.castShadow = false;
    let pc = 0;
    guard = 0;
    while (pc < 170 && guard++ < 6000) {
      const x = -780 + rnd() * 1560;
      const z = -780 + rnd() * 1560;
      if (route.distToTrack(x, z) < 15 || this.onRoad(x, z)) continue;
      const gy = approxGround(x, z);
      const sc = 0.9 + rnd() * 1.2;
      e.set(0, rnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy + 0.9 * sc, z), q, new THREE.Vector3(sc, sc, sc));
      cones.setMatrixAt(pc, m4);
      pc++;
    }
    cones.count = pc;
    this.group.add(cones);
  }

  private buildGrassTufts(): void {
    const rnd = mulberry32(777);
    const planeA = new THREE.PlaneGeometry(0.95, 0.8);
    planeA.translate(0, 0.38, 0);
    const planeB = planeA.clone();
    planeB.rotateY(Math.PI / 2);
    const tuftGeo = mergeGeometries([planeA, planeB])!;
    const tuftMat = new THREE.MeshStandardMaterial({
      map: grassBladeTexture(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1,
    });
    addWind(tuftMat, 0.13);
    const COUNT = 9000;
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, COUNT);
    tufts.receiveShadow = true;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const col = new THREE.Color();
    let placed = 0;
    let guard = 0;
    while (placed < COUNT && guard++ < COUNT * 6) {
      const sPos = rnd() * route.length;
      const pp = route.posAt(sPos);
      const side = route.sideAt(sPos);
      const off = (3 + 27 * Math.pow(rnd(), 1.6)) * (rnd() > 0.5 ? 1 : -1);
      const x = pp.x + side.x * off;
      const z = pp.z + side.z * off;
      if (this.onRoad(x, z)) continue;
      const gy = approxGround(x, z);
      const sc = 0.55 + rnd() * 0.75;
      e.set(0, rnd() * Math.PI, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy - 0.03, z), q, new THREE.Vector3(sc, sc, sc));
      tufts.setMatrixAt(placed, m4);
      const tint = 0.72 + rnd() * 0.4;
      col.setHSL(0.24 + rnd() * 0.04, 0.4, tint);
      tufts.setColorAt(placed, col);
      placed++;
    }
    tufts.count = placed;
    this.grassTufts = tufts;
    this.group.add(tufts);
  }

  private buildCardTrees(): void {
    const rnd = mulberry32(31415);
    const cardParts: THREE.BufferGeometry[] = [];
    for (const ry of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
      const pl = new THREE.PlaneGeometry(5.4, 4.8);
      pl.translate(0, 4.4, 0);
      pl.rotateY(ry);
      cardParts.push(pl);
    }
    const cardGeo = mergeGeometries(cardParts)!;
    const cardMat = new THREE.MeshStandardMaterial({
      map: leafCardTexture(), alphaTest: 0.38, side: THREE.DoubleSide, roughness: 0.95,
    });
    addWind(cardMat, 0.16);
    const COUNT = 550;
    const cards = new THREE.InstancedMesh(cardGeo, cardMat, COUNT);
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.3, 3.0, 7);
    trunkGeo.translate(0, 1.5, 0);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x4f3d2c, roughness: 0.95 }), COUNT);
    trunks.castShadow = true;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const col = new THREE.Color();
    let placed = 0;
    let guard = 0;
    while (placed < COUNT && guard++ < COUNT * 30) {
      let x: number;
      let z: number;
      if (rnd() < 0.62) {
        const sPos = rnd() * route.length;
        const pp = route.posAt(sPos);
        const side = route.sideAt(sPos);
        const off = (14 + 46 * Math.pow(rnd(), 1.4)) * (rnd() > 0.5 ? 1 : -1);
        x = pp.x + side.x * off;
        z = pp.z + side.z * off;
        if (route.inTunnel(sPos) || route.nearTunnelAhead(sPos, 30)) continue;
      } else {
        x = -760 + rnd() * 1520;
        z = -760 + rnd() * 1520;
        if (route.distToTrack(x, z) < 24) continue;
      }
      if (this.onRoad(x, z)) continue;
      if (route.distToTrack(x, z) < 13) continue;
      const gy = approxGround(x, z);
      const sc = 0.85 + rnd() * 0.9;
      e.set(0, rnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy - 0.08, z), q, new THREE.Vector3(sc, sc * (0.95 + rnd() * 0.3), sc));
      cards.setMatrixAt(placed, m4);
      trunks.setMatrixAt(placed, m4);
      col.setHSL(0.25 + rnd() * 0.05, 0.32 + rnd() * 0.16, 0.55 + rnd() * 0.3);
      cards.setColorAt(placed, col);
      placed++;
    }
    cards.count = placed;
    trunks.count = placed;
    this.group.add(cards, trunks);
  }

  private buildBoulders(): void {
    const loader = new GLTFLoader();
    const url = `${import.meta.env.BASE_URL}models/boulder_01/boulder_01_1k.gltf`;
    loader.load(url, (gltf) => {
      const rnd = mulberry32(2718);
      const src = gltf.scene;
      src.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      let placed = 0;
      let guard = 0;
      while (placed < 7 && guard++ < 300) {
        const sPos = rnd() * route.length;
        const pp = route.posAt(sPos);
        const side = route.sideAt(sPos);
        const off = (16 + rnd() * 55) * (rnd() > 0.5 ? 1 : -1);
        const x = pp.x + side.x * off;
        const z = pp.z + side.z * off;
        if (this.onRoad(x, z)) continue;
        const clone = src.clone(true);
        const sc = 0.5 + rnd() * 1.1;
        clone.scale.setScalar(sc);
        clone.rotation.y = rnd() * Math.PI * 2;
        clone.position.set(x, approxGround(x, z) - 0.12 * sc, z);
        this.group.add(clone);
        placed++;
      }
    }, undefined, () => { /* boulders are dressing; absence is fine */ });
  }

  setGrassVisible(v: boolean): void {
    if (this.grassTufts) this.grassTufts.visible = v;
  }

  private buildTown(): void {
    const rnd = mulberry32(808);
    const st2 = route.stations[2];
    const sp = route.posAt(st2.s);
    const side = route.sideAt(st2.s);
    const outward = (sp.x * side.x + sp.z * side.z >= 0 ? 1 : -1);
    const cx = sp.x + side.x * outward * 78;
    const cz = sp.z + side.z * outward * 78;
    const wallMats = [
      pbrMaterial("painted_plaster_wall", { rx: 2, ry: 1, withRoughMap: false, rough: 0.92 }),
      pbrMaterial("grey_plaster_02", { rx: 2, ry: 1, withRoughMap: false, rough: 0.92 }),
      pbrMaterial("brick_4", { rx: 2, ry: 1, withRoughMap: false, rough: 0.92 }),
      pbrMaterial("painted_plaster_wall", { rx: 2, ry: 1, withRoughMap: false, rough: 0.92, color: 0xe6d3ae }),
    ];
    const roofMat = pbrMaterial("clay_roof_tiles", { rx: 6, ry: 2 });
    const windowMats: THREE.Matrix4[] = [];
    const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x3d6034, roughness: 0.95 });
    const wallGeos: THREE.BufferGeometry[][] = wallMats.map(() => []);
    const roofGeos: THREE.BufferGeometry[] = [];
    const hedgeGeos: THREE.BufferGeometry[] = [];
    const chimGeos: THREE.BufferGeometry[] = [];
    let houses = 0;
    let guard = 0;
    while (houses < 19 && guard++ < 800) {
      const x = cx + (rnd() - 0.5) * 190;
      const z = cz + (rnd() - 0.5) * 190;
      if (route.distToTrack(x, z) < 26 || this.onRoad(x, z)) continue;
      const gy = approxGround(x, z);
      const w = 6 + rnd() * 4;
      const h = 3 + rnd() * 2.4;
      const d = 6 + rnd() * 3.5;
      const rotY = (rnd() > 0.5 ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.35;
      const houseM = new THREE.Matrix4().compose(
        new THREE.Vector3(x, gy, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
        new THREE.Vector3(1, 1, 1),
      );
      const variant = (rnd() * wallMats.length) | 0;
      const baseGeo = new RoundedBoxGeometry(w, h, d, 2, 0.07);
      baseGeo.translate(0, h / 2, 0);
      baseGeo.applyMatrix4(houseM);
      wallGeos[variant].push(baseGeo);
      const roofGeo = new THREE.ConeGeometry(Math.max(w, d) * 0.78, 1.8 + rnd() * 1.1, 4);
      roofGeo.rotateY(Math.PI / 4);
      roofGeo.scale(w / Math.max(w, d), 1, d / Math.max(w, d));
      roofGeo.translate(0, h + 1.0, 0);
      roofGeo.applyMatrix4(houseM);
      roofGeos.push(roofGeo);
      if (rnd() > 0.4) {
        const chimGeo = new THREE.BoxGeometry(0.55, 1.2, 0.55);
        chimGeo.translate(w * 0.28, h + 1.5, 0);
        chimGeo.applyMatrix4(houseM);
        chimGeos.push(chimGeo);
      }
      const hedgeGeo = new THREE.BoxGeometry(w * 0.9, 0.8, 0.5);
      hedgeGeo.translate(0, 0.4, d / 2 + 1.6);
      hedgeGeo.applyMatrix4(houseM);
      hedgeGeos.push(hedgeGeo);
      for (const faceSign of [1, -1]) {
        for (const wx of [-w * 0.28, w * 0.28]) {
          for (const wy of [h * 0.36, h * 0.68]) {
            const local = new THREE.Matrix4().compose(
              new THREE.Vector3(wx, wy, faceSign * (d / 2 + 0.04)),
              new THREE.Quaternion().setFromEuler(new THREE.Euler(0, faceSign > 0 ? 0 : Math.PI, 0)),
              new THREE.Vector3(1, 1, 1),
            );
            windowMats.push(new THREE.Matrix4().multiplyMatrices(houseM, local));
          }
        }
      }
      houses++;
    }
    wallGeos.forEach((parts, i) => {
      if (!parts.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(parts)!, wallMats[i]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    });
    if (roofGeos.length) {
      const roofs = new THREE.Mesh(mergeGeometries(roofGeos)!, roofMat);
      roofs.castShadow = true;
      this.group.add(roofs);
    }
    if (chimGeos.length) this.group.add(new THREE.Mesh(mergeGeometries(chimGeos)!, new THREE.MeshStandardMaterial({ color: 0x8a5a48, roughness: 0.9 })));
    if (hedgeGeos.length) {
      const hedges = new THREE.Mesh(mergeGeometries(hedgeGeos)!, hedgeMat);
      hedges.receiveShadow = true;
      this.group.add(hedges);
    }
    const winInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.95, 1.25, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x1e2c38, roughness: 0.08, metalness: 0.1 }),
      windowMats.length,
    );
    windowMats.forEach((m, i) => winInst.setMatrixAt(i, m));
    this.group.add(winInst);
  }

  private buildSkyline(): void {
    const rnd = mulberry32(2024);
    const cx = 820;
    const cz = -740;
    for (let v = 0; v < 3; v++) {
      const mat = new THREE.MeshStandardMaterial({
        map: skylineTexture(300 + v * 13), color: 0xb9cbdd, roughness: 0.85,
        emissive: 0x8899aa, emissiveMap: skylineTexture(300 + v * 13), emissiveIntensity: 0.22,
      });
      const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, 14);
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      for (let i = 0; i < 14; i++) {
        const x = cx + (rnd() - 0.5) * 330;
        const z = cz + (rnd() - 0.5) * 260;
        const w = 20 + rnd() * 22;
        const h = 38 + rnd() * rnd() * 115;
        const gy = approxGround(x, z);
        m4.compose(new THREE.Vector3(x, gy + h / 2 - 4, z), q, new THREE.Vector3(w, h, w * (0.7 + rnd() * 0.5)));
        inst.setMatrixAt(i, m4);
      }
      this.group.add(inst);
    }
  }

  private buildCar(color: number): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new RoundedBoxGeometry(1.82, 0.62, 4.35, 2, 0.12), new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.5 }));
    body.position.y = 0.62;
    body.castShadow = true;
    g.add(body);
    const cabin = new THREE.Mesh(new RoundedBoxGeometry(1.62, 0.58, 2.15, 2, 0.14), new THREE.MeshStandardMaterial({ color: 0x22303d, roughness: 0.15, metalness: 0.6 }));
    cabin.position.set(0, 1.18, -0.2);
    cabin.castShadow = true;
    g.add(cabin);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1c1f23, roughness: 0.9 });
    const wheelParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.85, 0.85]) {
      for (const sz of [-1.45, 1.45]) {
        const wg = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
        wg.rotateZ(Math.PI / 2);
        wg.translate(sx, 0.34, sz);
        wheelParts.push(wg);
      }
    }
    g.add(new THREE.Mesh(mergeGeometries(wheelParts)!, wheelMat));
    const hlParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.55, 0.55]) {
      const hg = new THREE.SphereGeometry(0.11, 8, 8);
      hg.translate(sx, 0.68, 2.16);
      hlParts.push(hg);
    }
    g.add(new THREE.Mesh(mergeGeometries(hlParts)!, new THREE.MeshStandardMaterial({ color: 0xfff2cf, emissive: 0xffca7a, emissiveIntensity: 0.8 })));
    return g;
  }

  private buildCrossing(s: number): void {
    const rnd = mulberry32(3000 + ((s * 7) | 0));
    const p = route.posAt(s);
    const t = route.tanAt(s);
    const side = route.sideAt(s);
    const g = new THREE.Group();
    g.position.set(p.x, p.y, p.z);
    g.rotation.order = "YXZ";
    g.rotation.y = Math.atan2(t.x, t.z);
    const asphalt = pbrMaterial("asphalt_03", { rough: 0.96 });
    const roadLen = 160;
    const segN = 28;
    const roadGeo = new THREE.PlaneGeometry(6.8, roadLen, 1, segN);
    roadGeo.rotateX(-Math.PI / 2);
    {
      const pos = roadGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const lz = pos.getZ(i);
        const wx = p.x + lx * side.x + lz * t.x;
        const wz = p.z + lx * side.z + lz * t.z;
        pos.setY(i, approxGround(wx, wz) - p.y + 0.07);
      }
      roadGeo.computeVertexNormals();
    }
    {
      const uvA = roadGeo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uvA.count; i++) uvA.setXY(i, uvA.getX(i) * 2, uvA.getY(i) * 30);
    }
    const road = new THREE.Mesh(roadGeo, asphalt);
    road.rotation.y = Math.PI / 2;
    road.receiveShadow = true;
    g.add(road);
    const hatch = new THREE.Mesh(
      new THREE.PlaneGeometry(6.6, 6.4),
      new THREE.MeshStandardMaterial({ map: crossingMarkingTexture(), transparent: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -1 }),
    );
    hatch.rotation.x = -Math.PI / 2;
    hatch.position.set(0, 0.15, 0);
    g.add(hatch);
    for (const [lx, lz] of [[-5.4, -1.7], [5.4, 1.7]] as Array<[number, number]>) {
      const stopLine = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 3.1), new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.85 }));
      stopLine.rotation.x = -Math.PI / 2;
      stopLine.position.set(lx, 0.14, lz);
      g.add(stopLine);
    }
    for (let u = -roadLen / 2 + 4; u < roadLen / 2; u += 6) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 2.6), new THREE.MeshStandardMaterial({ color: 0xd8d2b8, roughness: 0.8 }));
      dash.rotation.x = -Math.PI / 2;
      dash.rotation.z = Math.PI / 2;
      dash.position.set(u, 0.12, 0);
      g.add(dash);
    }
    const rig: CrossingRig = { s, barriers: [], lightMats: [], cars: [], active: false, angle: 0 };
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.5, metalness: 0.7 });
    for (const sx of [-4.6, 4.6]) {
      const post = new THREE.Group();
      post.position.set(sx, 0, -4.4);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3.4, 8), poleMat);
      pole.position.y = 1.7;
      pole.castShadow = true;
      post.add(pole);
      for (const rz of [0.7, -0.7]) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.04), new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.6 }));
        blade.position.y = 3.35;
        blade.rotation.x = rz;
        post.add(blade);
      }
      const lampMats: THREE.MeshStandardMaterial[] = [];
      for (const lx of [-0.28, 0.28]) {
        const holder = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.18), poleMat);
        holder.position.set(lx, 2.75, 0.1);
        post.add(holder);
        const lm = new THREE.MeshStandardMaterial({ color: 0x551111, emissive: 0xff2a1a, emissiveIntensity: 0.05 });
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 14), lm);
        lamp.rotation.x = Math.PI / 2;
        lamp.position.set(lx, 2.75, 0.22);
        post.add(lamp);
        lampMats.push(lm);
      }
      rig.lightMats.push(lampMats[0], lampMats[1]);
      const pivot = new THREE.Group();
      pivot.position.set(sx > 0 ? -0.3 : 0.3, 1.05, 0.25);
      for (let i = 0; i < 6; i++) {
        const segBar = new THREE.Mesh(
          new THREE.BoxGeometry(0.55, 0.16, 0.07),
          new THREE.MeshStandardMaterial({ color: i % 2 ? 0xe8e4da : 0xd23b2a, roughness: 0.55 }),
        );
        segBar.position.set((sx > 0 ? -1 : 1) * (0.45 + i * 0.58), 0, 0);
        segBar.castShadow = true;
        pivot.add(segBar);
      }
      pivot.userData.dirSign = sx > 0 ? -1 : 1;
      post.add(pivot);
      rig.barriers.push(pivot);
      g.add(post);
    }
    const carCols = [0xb0402f, 0x2f5f8a, 0xd8d2c4, 0x3d7a4a, 0xd9a441, 0x6a4a8a];
    for (const dir of [1, -1]) {
      for (let slot = 0; slot < 2; slot++) {
        const car = this.buildCar(carCols[(rnd() * carCols.length) | 0]);
        g.add(car);
        rig.cars.push({ group: car, dir, u: dir * (30 + slot * 26 + rnd() * 10), speed: 0, slot, hop: 0 });
      }
    }
    this.group.add(g);
    this.crossings.push(rig);
  }

  private buildRain(): void {
    const N = 2200;
    this.rainPos = new Float32Array(N * 3);
    const rnd = mulberry32(13);
    for (let i = 0; i < N; i++) {
      this.rainPos[i * 3] = (rnd() - 0.5) * 90;
      this.rainPos[i * 3 + 1] = rnd() * 46;
      this.rainPos[i * 3 + 2] = (rnd() - 0.5) * 90;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.rainPos, 3));
    const c = document.createElement("canvas");
    c.width = 16; c.height = 64;
    const ctx2 = c.getContext("2d")!;
    const grad = ctx2.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, "rgba(210,230,245,0)");
    grad.addColorStop(0.5, "rgba(210,230,245,0.85)");
    grad.addColorStop(1, "rgba(210,230,245,0)");
    ctx2.fillStyle = grad;
    ctx2.fillRect(6, 0, 4, 64);
    const streak = new THREE.CanvasTexture(c);
    const mat = new THREE.PointsMaterial({
      size: 1.5, map: streak, transparent: true, opacity: 0.55, color: 0xcfe2f2,
      depthWrite: false, sizeAttenuation: true,
    });
    this.rain = new THREE.Points(geo, mat);
    this.rain.visible = false;
    this.rain.frustumCulled = false;
    this.group.add(this.rain);
  }

  waveAtCrossingNear(trainS: number): boolean {
    for (const rig of this.crossings) {
      const ahead = route.distAhead(trainS, rig.s);
      if (ahead < 90) {
        for (const car of rig.cars) car.hop = 0.7;
        return true;
      }
    }
    return false;
  }

  crossingAheadDist(trainS: number): number {
    let best = Infinity;
    for (const c of route.crossings) best = Math.min(best, route.distAhead(trainS, c.s));
    return best;
  }

  update(dt: number, trainS: number, rainOn: boolean, camPos: THREE.Vector3): boolean {
    this.time += dt;
    WIND_TIME.value = this.time;
    let bellEdge = false;
    for (const cloud of this.clouds) {
      cloud.position.x += dt * 2.2;
      if (cloud.position.x > 1000) cloud.position.x = -1000;
    }
    for (const rig of this.crossings) {
      const ahead = route.distAhead(trainS, rig.s);
      const tailAhead = route.distAhead(trainS - 74, rig.s);
      const nowActive = ahead < 175 || tailAhead < 92;
      if (nowActive && !rig.active) bellEdge = true;
      rig.active = nowActive;
      const targetAngle = nowActive ? 0.06 : 1.35;
      rig.angle += (targetAngle - rig.angle) * Math.min(1, dt * 1.8);
      for (const b of rig.barriers) b.rotation.z = rig.angle * (b.userData.dirSign as number);
      const flash = Math.sin(this.time * 7) > 0;
      rig.lightMats.forEach((m, i) => {
        const on = nowActive && (((i % 2 === 0) && flash) || ((i % 2 === 1) && !flash));
        m.emissiveIntensity = on ? 3.2 : 0.05;
      });
      const p = route.posAt(rig.s);
      const side = route.sideAt(rig.s);
      for (const car of rig.cars) {
        const stopU = car.dir > 0 ? -7.2 - car.slot * 6.4 : 7.2 + car.slot * 6.4;
        let targetSpeed = 8.5;
        if (nowActive) {
          const distToStop = (stopU - car.u) * car.dir;
          if (distToStop < 14 && distToStop > -2) targetSpeed = Math.max(0, distToStop * 0.55);
          if (distToStop <= 0.2) { car.u = stopU; targetSpeed = 0; }
        }
        car.speed += (targetSpeed - car.speed) * Math.min(1, dt * 2.2);
        car.u += car.dir * car.speed * dt;
        if (car.u > 82) car.u = -82;
        if (car.u < -82) car.u = 82;
        if (car.hop > 0) car.hop -= dt;
        const lane = -car.dir * 1.7;
        const wx = p.x + side.x * car.u + -side.z * lane;
        const wz = p.z + side.z * car.u + side.x * lane;
        const gy = approxGround(wx, wz);
        car.group.position.set(car.u, (gy - p.y) + (car.hop > 0 ? Math.abs(Math.sin(car.hop * 14)) * 0.14 : 0), lane);
        car.group.rotation.y = car.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
    }
    this.rain.visible = rainOn;
    if (rainOn) {
      const pos = this.rainPos;
      for (let i = 0; i < pos.length; i += 3) {
        pos[i + 1] -= dt * 30;
        pos[i] += dt * 3.5;
        if (pos[i + 1] < 0) {
          pos[i + 1] += 46;
          pos[i] = (Math.random() - 0.5) * 90;
          pos[i + 2] = (Math.random() - 0.5) * 90;
        }
        if (pos[i] > 45) pos[i] -= 90;
      }
      (this.rain.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      this.rain.position.set(camPos.x, camPos.y - 2, camPos.z);
    }
    return bellEdge;
  }
}
