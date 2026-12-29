import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { route } from "./track";
import { mulberry32, houseTexture, skylineTexture, cloudTexture, glowTexture } from "./textures";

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
  return flat * h + (1 - flat) * (near.y - 0.32);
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
  private time = 0;
  private rainPos!: Float32Array;

  constructor() {
    this.buildClouds();
    this.buildTrees();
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
    const trunkGeo = new THREE.CylinderGeometry(0.13, 0.24, 2.6, 6);
    trunkGeo.translate(0, 1.3, 0);
    const canopyGeo = new THREE.IcosahedronGeometry(1.7, 1);
    {
      const p = canopyGeo.attributes.position as THREE.BufferAttribute;
      const r2 = mulberry32(5);
      for (let i = 0; i < p.count; i++) {
        const f = 0.82 + r2() * 0.42;
        p.setXYZ(i, p.getX(i) * f, p.getY(i) * f * 0.85, p.getZ(i) * f);
      }
      canopyGeo.computeVertexNormals();
    }
    const N = 920;
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.95 }), N);
    const canopies = new THREE.InstancedMesh(
      canopyGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }),
      N,
    );
    canopies.castShadow = true;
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
      m4.compose(new THREE.Vector3(x, gy + 2.6 * sc + 1.1 * sc, z), q, new THREE.Vector3(sc, sc * (0.9 + rnd() * 0.35), sc));
      canopies.setMatrixAt(placed, m4);
      col.setHSL(0.25 + rnd() * 0.06, 0.48 + rnd() * 0.18, 0.21 + rnd() * 0.12);
      canopies.setColorAt(placed, col);
      placed++;
      if (placed >= 620) break;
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
      m4.compose(new THREE.Vector3(x, gy + 2.6 * sc + 1.1 * sc, z), q, new THREE.Vector3(sc, sc * (0.9 + rnd() * 0.35), sc));
      canopies.setMatrixAt(placed, m4);
      col.setHSL(0.25 + rnd() * 0.06, 0.48 + rnd() * 0.18, 0.21 + rnd() * 0.12);
      canopies.setColorAt(placed, col);
      placed++;
    }
    trunks.count = placed;
    canopies.count = placed;
    this.group.add(trunks, canopies);
    const coneGeo = new THREE.ConeGeometry(1.5, 4.6, 8);
    coneGeo.translate(0, 2.3, 0);
    const cones = new THREE.InstancedMesh(coneGeo, new THREE.MeshStandardMaterial({ color: 0x2f5233, roughness: 0.92, flatShading: true }), 170);
    cones.castShadow = true;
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
      m4.compose(new THREE.Vector3(x, gy + 1.4 * sc, z), q, new THREE.Vector3(sc, sc, sc));
      cones.setMatrixAt(pc, m4);
      pc++;
    }
    cones.count = pc;
    this.group.add(cones);
  }

  private buildTown(): void {
    const rnd = mulberry32(808);
    const st2 = route.stations[2];
    const sp = route.posAt(st2.s);
    const side = route.sideAt(st2.s);
    const outward = (sp.x * side.x + sp.z * side.z >= 0 ? 1 : -1);
    const cx = sp.x + side.x * outward * 78;
    const cz = sp.z + side.z * outward * 78;
    const wallCols = ["#e3d7be", "#9a5a44", "#c9b8a0", "#8d99a4"];
    const wallMats = wallCols.map((c, i) => new THREE.MeshStandardMaterial({ map: houseTexture(c, 60 + i * 7), roughness: 0.9 }));
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4c5560, roughness: 0.75 });
    const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x3d6034, roughness: 0.95 });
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
      const g = new THREE.Group();
      g.position.set(x, gy, z);
      g.rotation.y = (rnd() > 0.5 ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.35;
      const base = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, 0.07), wallMats[(rnd() * wallMats.length) | 0]);
      base.position.y = h / 2;
      base.castShadow = true; base.receiveShadow = true;
      g.add(base);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.78, 1.8 + rnd() * 1.1, 4), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
      roof.position.y = h + 1.0;
      roof.castShadow = true;
      g.add(roof);
      if (rnd() > 0.4) {
        const chim = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.2, 0.55), new THREE.MeshStandardMaterial({ color: 0x8a5a48, roughness: 0.9 }));
        chim.position.set(w * 0.28, h + 1.5, 0);
        g.add(chim);
      }
      const hedge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, 0.8, 0.5), hedgeMat);
      hedge.position.set(0, 0.4, d / 2 + 1.6);
      g.add(hedge);
      this.group.add(g);
      houses++;
    }
  }

  private buildSkyline(): void {
    const rnd = mulberry32(2024);
    const cx = 580;
    const cz = -520;
    for (let v = 0; v < 3; v++) {
      const mat = new THREE.MeshStandardMaterial({
        map: skylineTexture(300 + v * 13), color: 0x9db2c8, roughness: 0.85,
        emissive: 0x8899aa, emissiveMap: skylineTexture(300 + v * 13), emissiveIntensity: 0.15,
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
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1c1f23, roughness: 0.9 });
    for (const sx of [-0.85, 0.85]) {
      for (const sz of [-1.45, 1.45]) {
        const w = new THREE.Mesh(wheelGeo, wheelMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(sx, 0.34, sz);
        g.add(w);
      }
    }
    for (const sx of [-0.55, 0.55]) {
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshStandardMaterial({ color: 0xfff2cf, emissive: 0xffca7a, emissiveIntensity: 0.8 }));
      hl.position.set(sx, 0.68, 2.16);
      g.add(hl);
    }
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
    const asphalt = new THREE.MeshStandardMaterial({ color: 0x3b3f44, roughness: 0.92 });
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
    const road = new THREE.Mesh(roadGeo, asphalt);
    road.rotation.y = Math.PI / 2;
    road.receiveShadow = true;
    g.add(road);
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
    let bellEdge = false;
    for (const cloud of this.clouds) {
      cloud.position.x += dt * 2.2;
      if (cloud.position.x > 1000) cloud.position.x = -1000;
    }
    for (const rig of this.crossings) {
      const ahead = route.distAhead(trainS, rig.s);
      const tailAhead = route.distAhead(trainS - 79, rig.s);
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
