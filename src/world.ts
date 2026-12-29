import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { route } from "./track";
import {
  mulberry32, groundTexture, ballastTexture, concreteTexture, brickTexture,
  signTexture, glowTexture,
} from "./textures";

function std(color: number, rough = 0.8, metal = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}

const smooth = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

interface PassengerAnim {
  fig: THREE.Group;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  mode: "board" | "alight";
  active: boolean;
}

interface StationRig {
  group: THREE.Group;
  ring: THREE.Mesh;
  waiting: THREE.Group[];
  anims: PassengerAnim[];
}

function profileStrip(
  offsets: Array<[number, number]>,
  yBase: number,
  steps = 900,
  uvLen = 10,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const L = route.length;
  for (let i = 0; i <= steps; i++) {
    const s = (i / steps) * L;
    const p = route.posAt(s);
    const side = route.sideAt(s);
    for (const [off, dy] of offsets) {
      pos.push(p.x + side.x * off, p.y + yBase + dy, p.z + side.z * off);
      uv.push(s / uvLen, off);
    }
    if (i < steps) {
      const a = i * offsets.length;
      const b = a + offsets.length;
      for (let j = 0; j < offsets.length - 1; j++) {
        idx.push(a + j, b + j, a + j + 1, b + j, b + j + 1, a + j + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class World {
  group = new THREE.Group();
  sun!: THREE.DirectionalLight;
  hemi!: THREE.HemisphereLight;
  tunnelDark = 0;
  wetMaterials: THREE.MeshStandardMaterial[] = [];
  private stations: StationRig[] = [];
  private rnd = mulberry32(99);
  private time = 0;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.buildSky(scene, renderer);
    this.buildTerrain();
    this.buildTrack();
    for (const st of route.stations) this.buildStation(st.name, st.s, st.color);
    this.buildTunnel();
  }

  private buildSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    const sunDir = new THREE.Vector3(-0.45, 0.62, -0.35).normalize();
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        sunDir: { value: sunDir },
        zenith: { value: new THREE.Color(0x3d6fb4) },
        horizon: { value: new THREE.Color(0xcfe3f2) },
        groundGlow: { value: new THREE.Color(0x9db38e) },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        varying vec3 vDir; uniform vec3 sunDir; uniform vec3 zenith; uniform vec3 horizon; uniform vec3 groundGlow;
        void main(){
          float h = clamp(vDir.y, -1.0, 1.0);
          vec3 col = h > 0.0 ? mix(horizon, zenith, pow(h, 0.62)) : mix(horizon, groundGlow, clamp(-h*3.0,0.0,1.0));
          float d = max(dot(vDir, sunDir), 0.0);
          col += vec3(1.0, 0.93, 0.78) * pow(d, 700.0) * 3.2;
          col += vec3(1.0, 0.90, 0.70) * pow(d, 18.0) * 0.28;
          col += vec3(0.9, 0.85, 0.7) * pow(d, 3.0) * 0.08;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(3200, 32, 18), skyMat);
    scene.add(sky);
    this.hemi = new THREE.HemisphereLight(0xbdd7f2, 0x5e8f47, 0.85);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -90; sc.right = 90; sc.top = 90; sc.bottom = -90;
    sc.near = 20; sc.far = 520;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    this.sun.position.copy(sunDir.clone().multiplyScalar(260));
    scene.add(this.sun, this.sun.target);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 16, 12), skyMat));
    const gen = new THREE.PMREMGenerator(renderer);
    scene.environment = gen.fromScene(envScene, 0.04).texture;
    gen.dispose();
  }

  private buildTerrain(): void {
    const size = 1750;
    const seg = 150;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const tPos = route.posAt((route.tunnel.s0 + route.tunnel.s1) / 2);
    const tTan = route.tanAt((route.tunnel.s0 + route.tunnel.s1) / 2);
    const tSide = route.sideAt((route.tunnel.s0 + route.tunnel.s1) / 2);
    const hash = (x: number, z: number) => {
      const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const cA = new THREE.Color(0xffffff);
    const cB = new THREE.Color(0xb9a06a);
    const cC = new THREE.Color(0x8fae62);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const near = route.nearestTrack(x, z);
      const inTunnelS = near.s >= route.tunnel.s0 - 12 && near.s <= route.tunnel.s1 + 12;
      let h = 5.5 * Math.sin(x * 0.011 + 1.7) * Math.cos(z * 0.009 + 0.4)
        + 2.4 * Math.sin(x * 0.031) * Math.sin(z * 0.027 + 2.0)
        + 12 * smooth(480, 850, Math.hypot(x, z));
      const rx = x - tPos.x;
      const rz = z - tPos.z;
      const along = rx * tTan.x + rz * tTan.z;
      const perp = rx * tSide.x + rz * tSide.z;
      const q = (along / 118) * (along / 118) + (perp / 52) * (perp / 52);
      if (q < 1) h = Math.max(h, tPos.y + 1 + 27 * Math.sqrt(1 - q));
      const flat = smooth(13, 42, near.d);
      const target = flat * h + (1 - flat) * (near.y - 0.32);
      pos.setY(i, inTunnelS && q < 1.6 ? h : target);
      const fieldN = Math.sin(x * 0.004 + z * 0.003 + 1.3) + Math.sin(x * 0.0013 - z * 0.005 + 4.0);
      tmp.copy(cA);
      if (near.d > 45) {
        if (fieldN > 1.05) tmp.lerp(cB, Math.min(0.7, (fieldN - 1.05) * 0.9));
        else if (fieldN < -1.15) tmp.lerp(cC, Math.min(0.55, (-fieldN - 1.15) * 0.7));
      }
      const jitter = 0.94 + hash(x * 0.7, z * 0.7) * 0.1;
      colors[i * 3] = tmp.r * jitter;
      colors[i * 3 + 1] = tmp.g * jitter;
      colors[i * 3 + 2] = tmp.b * jitter;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const groundMat = new THREE.MeshStandardMaterial({
      map: groundTexture(), vertexColors: true, roughness: 0.95, metalness: 0,
    });
    this.wetMaterials.push(groundMat);
    const ground = new THREE.Mesh(geo, groundMat);
    ground.receiveShadow = true;
    this.group.add(ground);
  }

  private buildTrack(): void {
    const ballastMat = new THREE.MeshStandardMaterial({ map: ballastTexture(), roughness: 1 });
    const ballast = new THREE.Mesh(profileStrip([[-2.7, 0], [2.7, 0]], 0.1), ballastMat);
    ballast.receiveShadow = true;
    this.group.add(ballast);
    const railMat = new THREE.MeshStandardMaterial({ color: 0xb8bec6, roughness: 0.32, metalness: 0.92 });
    this.wetMaterials.push(railMat);
    for (const off of [-0.75, 0.75]) {
      const profile: Array<[number, number]> = [
        [off - 0.09, 0.3], [off - 0.09, 0.42], [off + 0.09, 0.42], [off + 0.09, 0.3],
      ];
      const rail = new THREE.Mesh(profileStrip(profile, 0), railMat);
      rail.castShadow = false;
      rail.receiveShadow = true;
      this.group.add(rail);
    }
    const sleeperGeo = new THREE.BoxGeometry(2.5, 0.13, 0.27);
    const sleeperMat = std(0x4a3a2c, 0.95);
    const spacing = 0.72;
    const count = Math.floor(route.length / spacing);
    const sleepers = new THREE.InstancedMesh(sleeperGeo, sleeperMat, count);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const e = new THREE.Euler();
    for (let i = 0; i < count; i++) {
      const s = i * spacing;
      const p = route.posAt(s);
      const t = route.tanAt(s);
      e.set(0, Math.atan2(t.x, t.z), 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(p.x, p.y + 0.24, p.z), q, new THREE.Vector3(1, 1, 1));
      sleepers.setMatrixAt(i, m4);
    }
    void up;
    sleepers.receiveShadow = true;
    this.group.add(sleepers);
  }

  private figure(rnd: () => number): THREE.Group {
    const g = new THREE.Group();
    const coat = new THREE.Color().setHSL(rnd(), 0.55, 0.45);
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.21, 0.72, 3, 10),
      new THREE.MeshStandardMaterial({ color: coat, roughness: 0.85 }),
    );
    body.position.y = 0.78;
    body.castShadow = true;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.165, 14, 12),
      std(new THREE.Color().setHSL(0.08, 0.45, 0.55 + rnd() * 0.2).getHex(), 0.7),
    );
    head.position.y = 1.52;
    head.castShadow = true;
    g.add(body, head);
    if (rnd() > 0.55) {
      const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.2, 0.14, 12), std(0x33302c, 0.9));
      hat.position.y = 1.66;
      g.add(hat);
    }
    const sc = 0.82 + rnd() * 0.3;
    g.scale.setScalar(sc);
    return g;
  }

  private buildStation(name: string, s: number, color: string): void {
    const rnd = mulberry32(1000 + ((s * 10) | 0));
    const p = route.posAt(s);
    const t = route.tanAt(s);
    const g = new THREE.Group();
    g.position.copy(p);
    g.rotation.order = "YXZ";
    g.rotation.y = Math.atan2(t.x, t.z);
    g.rotation.x = -Math.asin(THREE.MathUtils.clamp(t.y, -1, 1));
    const brick = new THREE.MeshStandardMaterial({ map: brickTexture(), roughness: 0.9 });
    const platform = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.05, 96), std(0x8d8a84, 0.95));
    platform.position.set(-3.9, 0.55, -38);
    platform.receiveShadow = true; platform.castShadow = true;
    g.add(platform);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 96), std(0xe8b33a, 0.7));
    edge.position.set(-2.35, 1.1, -38);
    g.add(edge);
    const roofMat = std(0x4c5560, 0.6, 0.3);
    this.wetMaterials.push(roofMat);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.14, 64), roofMat);
    roof.position.set(-4.3, 3.55, -38);
    roof.castShadow = true;
    g.add(roof);
    for (let z = -66; z <= -10; z += 14) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.5, 8), std(0x39414a, 0.5, 0.6));
      col.position.set(-5.2, 2.3, z);
      col.castShadow = true;
      g.add(col);
      const lampHead = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xfff3d0, emissive: 0xffca7a, emissiveIntensity: 0.7 }),
      );
      lampHead.position.set(-5.2, 3.35, z);
      g.add(lampHead);
    }
    const signMat = new THREE.MeshStandardMaterial({ map: signTexture(name, color), roughness: 0.6 });
    for (const z of [-16, -60]) {
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 1.15), signMat);
      sign.position.set(-2.45, 2.9, z);
      sign.rotation.y = Math.PI / 2;
      g.add(sign);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 1.15), signMat);
      back.position.set(-4.32, 2.9, z);
      back.rotation.y = -Math.PI / 2;
      g.add(back);
    }
    const building = new THREE.Mesh(new RoundedBoxGeometry(4.5, 3.1, 10, 2, 0.08), brick);
    building.position.set(-9.5, 1.8, -48);
    building.castShadow = true; building.receiveShadow = true;
    g.add(building);
    const broof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 3.4, 1.7, 4, 1), std(0x4c5560, 0.7));
    broof.rotation.y = Math.PI / 4;
    broof.scale.set(1, 1, 1.9);
    broof.position.set(-9.5, 4.15, -48);
    broof.castShadow = true;
    g.add(broof);
    for (let i = 0; i < 5; i++) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 2.2), std(0x5a4632, 0.85));
      bench.position.set(-5.0, 1.5, -64 + i * 13);
      bench.castShadow = true;
      g.add(bench);
    }
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.55, 40),
      new THREE.MeshBasicMaterial({ color: 0x7fe388, transparent: true, opacity: 0.0, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(-2.55, 1.12, 0);
    g.add(ring);
    const waiting: THREE.Group[] = [];
    const nWait = 4 + ((rnd() * 4) | 0);
    for (let i = 0; i < nWait; i++) {
      const fig = this.figure(rnd);
      fig.position.set(-4.0 - rnd() * 1.2, 1.08, -72 + rnd() * 64);
      fig.rotation.y = Math.PI / 2;
      g.add(fig);
      waiting.push(fig);
    }
    this.group.add(g);
    this.stations.push({ group: g, ring, waiting, anims: [] });
  }

  private doorZs(): number[] {
    const zs: number[] = [];
    for (const off of [0, -21.5, -43, -64.5]) for (const dz of [-5, 5]) zs.push(off + dz);
    return zs;
  }

  serveStation(idx: number): { boarded: number; alighted: number } {
    const rig = this.stations[idx];
    const zs = this.doorZs();
    let boarded = 0;
    for (const fig of rig.waiting) {
      let best = zs[0];
      let bd = Infinity;
      for (const z of zs) { const d = Math.abs(z - fig.position.z); if (d < bd) { bd = d; best = z; } }
      rig.anims.push({
        fig, from: fig.position.clone(),
        to: new THREE.Vector3(-2.0, 1.08, best),
        t: 0, dur: 2.2 + this.rnd() * 1.4, mode: "board", active: true,
      });
      boarded++;
    }
    rig.waiting = [];
    const nAlight = 3 + ((this.rnd() * 4) | 0);
    for (let i = 0; i < nAlight; i++) {
      const fig = this.figure(this.rnd);
      const z = zs[(this.rnd() * zs.length) | 0];
      fig.position.set(-2.0, 1.08, z);
      rig.group.add(fig);
      rig.anims.push({
        fig, from: fig.position.clone(),
        to: new THREE.Vector3(-4.4 - this.rnd() * 1.2, 1.08, z - 6 + this.rnd() * 12),
        t: 0, dur: 2.5 + this.rnd() * 1.5, mode: "alight", active: true,
      });
    }
    return { boarded, alighted: nAlight };
  }

  resetStations(): void {
    for (let i = 0; i < this.stations.length; i++) {
      const rig = this.stations[i];
      for (const fig of rig.waiting) rig.group.remove(fig);
      for (const an of rig.anims) rig.group.remove(an.fig);
      rig.waiting = [];
      rig.anims = [];
      this.respawnWaiting(i);
    }
  }

  respawnWaiting(idx: number): void {
    const rig = this.stations[idx];
    const rnd = mulberry32(5000 + idx * 131 + ((this.rnd() * 100000) | 0));
    const n = 3 + ((rnd() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const fig = this.figure(rnd);
      fig.position.set(-4.0 - rnd() * 1.2, 1.08, -72 + rnd() * 64);
      fig.rotation.y = Math.PI / 2;
      rig.group.add(fig);
      rig.waiting.push(fig);
    }
  }

  private buildTunnel(): void {
    const { s0, s1 } = route.tunnel;
    const pts: THREE.Vector3[] = [];
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const p = route.posAt(s0 + ((s1 - s0) * i) / steps);
      p.y += 0.1;
      pts.push(p);
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tex = concreteTexture();
    tex.repeat.set(36, 2);
    const tubeMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, side: THREE.DoubleSide });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 5.6, 20, false), tubeMat);
    tube.receiveShadow = false;
    this.group.add(tube);
    const glowTex = glowTexture();
    for (let s = s0 + 14; s < s1 - 8; s += 25) {
      const p = route.posAt(s);
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 0.16, 0.5),
        new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffb46b, emissiveIntensity: 2.4 }),
      );
      lamp.position.set(p.x, p.y + 4.85, p.z);
      lamp.rotation.y = Math.atan2(route.tanAt(s).x, route.tanAt(s).z);
      this.group.add(lamp);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xffbe78, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      sp.scale.setScalar(7);
      sp.position.copy(lamp.position);
      this.group.add(sp);
    }
    const stone = new THREE.MeshStandardMaterial({ map: brickTexture("#5d646e"), roughness: 0.95 });
    for (const [sEnd, flip] of [[s0, 1], [s1, -1]] as Array<[number, number]>) {
      const p = route.posAt(sEnd);
      const t = route.tanAt(sEnd);
      const g = new THREE.Group();
      g.position.set(p.x, p.y, p.z);
      g.rotation.order = "YXZ";
      g.rotation.y = Math.atan2(t.x * flip, t.z * flip);
      for (const sx of [-4.6, 4.6]) {
        const pillar = new THREE.Mesh(new RoundedBoxGeometry(1.6, 7.2, 1.2, 2, 0.1), stone);
        pillar.position.set(sx, 3.4, 0);
        pillar.castShadow = true; pillar.receiveShadow = true;
        g.add(pillar);
        const wing = new THREE.Mesh(new THREE.BoxGeometry(5.5, 4.6, 0.9), stone);
        wing.position.set(sx * 1.85, 2.1, -1.6);
        wing.rotation.y = sx > 0 ? -0.5 : 0.5;
        wing.castShadow = true;
        g.add(wing);
      }
      const beam = new THREE.Mesh(new RoundedBoxGeometry(11.4, 2.3, 1.3, 2, 0.12), stone);
      beam.position.set(0, 7.3, 0);
      beam.castShadow = true;
      g.add(beam);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.5, 1.9), std(0x6b7280, 0.9));
      cap.position.set(0, 8.6, 0);
      g.add(cap);
      this.group.add(g);
    }
  }

  setWet(on: boolean): void {
    for (const m of this.wetMaterials) {
      m.roughness = on ? Math.max(0.12, m.roughness * 0.45) : (m === this.wetMaterials[0] ? 0.95 : m.roughness);
    }
    if (!on) for (const m of this.wetMaterials) m.roughness = m.userData.dry ?? m.roughness;
  }

  rememberDry(): void {
    for (const m of this.wetMaterials) m.userData.dry = m.roughness;
  }

  update(dt: number, trainS: number, targetStation: number): void {
    this.time += dt;
    const tp = route.posAt(trainS);
    const sunDir = new THREE.Vector3(-0.45, 0.62, -0.35).normalize();
    this.sun.position.copy(tp).addScaledVector(sunDir, 260);
    this.sun.target.position.copy(tp);
    const inT = route.inTunnel(trainS) ? 1 : 0;
    this.tunnelDark += (inT - this.tunnelDark) * Math.min(1, dt * 3);
    for (let i = 0; i < this.stations.length; i++) {
      const rig = this.stations[i];
      const ringMat = rig.ring.material as THREE.MeshBasicMaterial;
      ringMat.opacity = i === targetStation ? 0.55 + 0.4 * Math.sin(this.time * 4) : 0.0;
      const sc = 1 + (i === targetStation ? 0.12 * Math.sin(this.time * 4) : 0);
      rig.ring.scale.set(sc, sc, 1);
      for (let a = rig.anims.length - 1; a >= 0; a--) {
        const an = rig.anims[a];
        if (!an.active) continue;
        an.t += dt;
        const k = Math.min(1, an.t / an.dur);
        an.fig.position.lerpVectors(an.from, an.to, k);
        an.fig.position.y = an.from.y + Math.abs(Math.sin(an.t * 9)) * 0.05;
        const dx = an.to.x - an.from.x;
        const dz = an.to.z - an.from.z;
        if (dx * dx + dz * dz > 0.01) an.fig.rotation.y = Math.atan2(dx, dz);
        if (an.mode === "board" && k > 0.85) an.fig.scale.multiplyScalar(0.9);
        if (k >= 1) {
          an.active = false;
          rig.group.remove(an.fig);
          rig.anims.splice(a, 1);
        }
      }
      for (let wi = 0; wi < rig.waiting.length; wi++) {
        const fig = rig.waiting[wi];
        fig.position.y = 1.08 + Math.abs(Math.sin(this.time * 2 + wi * 1.7)) * 0.02;
      }
    }
  }
}
