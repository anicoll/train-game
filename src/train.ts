import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { trainSideTexture, dashTexture, glowTexture } from "./textures";
import { route } from "./track";

const LIVERY = "#14555a";
const CREAM = "#e8e2d2";

function mat(color: number, rough = 0.55, metal = 0.25): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}

function paintMat(color: number, rough = 0.38): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color, roughness: rough, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.18,
  });
}

export class Train {
  group = new THREE.Group();
  vehicles: THREE.Group[] = [];
  offsets = [0, -21.5, -43, -64.5];
  cabAnchor = new THREE.Object3D();
  private wheels: THREE.Mesh[] = [];
  private doors: Array<{ mesh: THREE.Mesh; home: THREE.Vector3; openX: number }> = [];
  private headlight!: THREE.SpotLight;
  private cone!: THREE.Mesh;
  private headGlow!: THREE.Sprite;
  private tailGlow!: THREE.Sprite;
  private powerLever!: THREE.Group;
  private brakeLever!: THREE.Group;
  private speedNeedle!: THREE.Group;
  private powerNeedle!: THREE.Group;
  private brakeNeedle!: THREE.Group;
  doorOpenAmt = 0;
  private envTex: THREE.Texture | null = null;
  private locoLen = 20;

  constructor(envTex?: THREE.Texture | null) {
    this.envTex = envTex ?? null;
    this.vehicles.push(this.buildLoco());
    for (let i = 0; i < 3; i++) this.vehicles.push(this.buildCar(i));
    for (const v of this.vehicles) this.group.add(v);
    this.group.name = "train";
  }

  private bogie(z: number): THREE.Group {
    const g = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.7, 4.2), mat(0x22252a, 0.8, 0.4));
    frame.position.set(0, 0.75, z);
    frame.castShadow = true;
    g.add(frame);
    for (const dz of [-1.3, 1.3]) {
      for (const dx of [-0.95, 0.95]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.22, 20), mat(0x33383f, 0.45, 0.8));
        w.rotation.z = Math.PI / 2;
        w.position.set(dx, 0.5, z + dz);
        w.castShadow = true;
        g.add(w);
        this.wheels.push(w);
      }
    }
    return g;
  }

  private sidePlanes(parent: THREE.Group, len: number, zoff = 0): void {
    const tex = trainSideTexture(LIVERY);
    const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.38, metalness: 0 });
    for (const side of [1, -1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.6, 2.2), m);
      p.position.set(side * 1.47, 2.35, zoff);
      p.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      parent.add(p);
    }
  }

  private addDoors(car: THREE.Group, len: number): void {
    for (const side of [1, -1]) {
      for (const dz of [-len / 4, len / 4]) {
        const dark = new THREE.Mesh(
          new THREE.PlaneGeometry(1.15, 1.95),
          new THREE.MeshStandardMaterial({ color: 0x1a140d, roughness: 0.9 }),
        );
        dark.position.set(side * 1.44, 2.05, dz);
        dark.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        car.add(dark);
        const door = new THREE.Mesh(new RoundedBoxGeometry(0.08, 1.95, 1.15, 2, 0.02), mat(0x14555a, 0.42, 0.05));
        door.position.set(side * 1.5, 2.05, dz);
        door.castShadow = true;
        car.add(door);
        this.doors.push({ mesh: door, home: door.position.clone(), openX: side * 0.62 });
        const win = new THREE.Mesh(
          new THREE.PlaneGeometry(0.8, 0.62),
          new THREE.MeshStandardMaterial({ color: 0x22303d, roughness: 0.15, metalness: 0.6 }),
        );
        win.position.set(side * 0.05, 0.35, 0);
        win.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        door.add(win);
      }
    }
  }

  private buildCar(index: number): THREE.Group {
    const len = 20;
    const car = new THREE.Group();
    car.name = "car" + index;
    const body = new THREE.Mesh(new RoundedBoxGeometry(2.9, 2.55, len, 3, 0.16), paintMat(0x14555a));
    body.position.y = 2.42;
    body.castShadow = true; body.receiveShadow = true;
    car.add(body);
    const roof = new THREE.Mesh(new RoundedBoxGeometry(2.55, 0.5, len - 1.2, 3, 0.2), paintMat(0xa8b0ae, 0.52));
    roof.position.y = 3.88;
    roof.castShadow = true;
    car.add(roof);
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.55, len - 2), mat(0x2c3036, 0.8, 0.3));
    skirt.position.y = 1.05;
    car.add(skirt);
    car.add(this.bogie(-len / 2 + 3.2));
    car.add(this.bogie(len / 2 - 3.2));
    if (index === 1) {
      const pan = new THREE.Group();
      const armMat = mat(0x3a3f46, 0.5, 0.7);
      for (const sx of [-0.7, 0.7]) {
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.2, 8), armMat);
        arm.position.set(sx, 4.9, 0);
        arm.rotation.x = 0.7;
        pan.add(arm);
      }
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.09, 0.7), armMat);
      shoe.position.set(0, 5.65, 0.6);
      shoe.castShadow = true;
      pan.add(shoe);
      pan.position.set(0, 0, -3);
      car.add(pan);
    }
    this.sidePlanes(car, len);
    this.addDoors(car, len);
    const coupler = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 1.4), mat(0x22252a, 0.8, 0.4));
    coupler.position.set(0, 1.15, len / 2 + 0.5);
    car.add(coupler);
    return car;
  }

  private lever(color: number): THREE.Group {
    const g = new THREE.Group();
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.55, 10), mat(0xb9c0c7, 0.35, 0.7));
    stick.position.y = 0.26;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 12), mat(color, 0.4, 0.2));
    knob.position.y = 0.56;
    knob.castShadow = true;
    g.add(stick, knob);
    return g;
  }

  private needle(x: number, y: number, z: number): THREE.Group {
    const g = new THREE.Group();
    const n = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.012), mat(0xff5040, 0.4, 0.1));
    n.position.y = 0.13;
    g.add(n);
    g.position.set(x, y, z);
    return g;
  }

  private buildLoco(): THREE.Group {
    const loco = new THREE.Group();
    loco.name = "loco";
    const len = this.locoLen;
    const bodyLen = len - 4.2;
    const body = new THREE.Mesh(new RoundedBoxGeometry(2.9, 2.55, bodyLen, 3, 0.16), paintMat(0x14555a));
    body.position.set(0, 2.42, -2.1);
    body.castShadow = true; body.receiveShadow = true;
    loco.add(body);
    const roof = new THREE.Mesh(new RoundedBoxGeometry(2.55, 0.5, bodyLen - 1.2, 3, 0.2), paintMat(0xa8b0ae, 0.52));
    roof.position.set(0, 3.88, -2.1);
    roof.castShadow = true;
    loco.add(roof);
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.55, len - 2), mat(0x2c3036, 0.8, 0.3));
    skirt.position.set(0, 1.05, -1);
    loco.add(skirt);
    loco.add(this.bogie(-len / 2 + 3.2));
    loco.add(this.bogie(len / 2 - 3.2));
    const yellow = paintMat(0xe8b33a, 0.42);
    const lowerFront = new THREE.Mesh(new RoundedBoxGeometry(2.9, 1.05, 0.55, 2, 0.1), yellow);
    lowerFront.position.set(0, 1.62, len / 2 - 0.28);
    lowerFront.castShadow = true;
    loco.add(lowerFront);
    const header = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.45, 0.4), yellow);
    header.position.set(0, 3.5, len / 2 - 0.2);
    loco.add(header);
    for (const px of [-1.38, 0, 1.38]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.35, 0.3), yellow);
      pillar.position.set(px, 2.72, len / 2 - 0.15);
      loco.add(pillar);
    }
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x7e9db3, transparent: true, opacity: 0.32, roughness: 0.04, metalness: 0, depthWrite: false, envMap: this.envTex ?? undefined, envMapIntensity: 1.6 });
    for (const gx of [-0.7, 0.7]) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 1.3), glassMat);
      pane.position.set(gx, 2.72, len / 2 - 0.14);
      pane.renderOrder = 5;
      loco.add(pane);
    }
    for (const sx of [-1.05, 1.05]) {
      const lamp = new THREE.Mesh(
        new THREE.CylinderGeometry(0.17, 0.19, 0.18, 16),
        new THREE.MeshStandardMaterial({ color: 0xfff2cf, emissive: 0x000000, roughness: 0.3 }),
      );
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(sx, 1.85, len / 2 + 0.06);
      loco.add(lamp);
    }
    this.headlight = new THREE.SpotLight(0xffe2a8, 0, 140, 0.42, 0.55, 1.4);
    this.headlight.position.set(0, 2.1, len / 2 + 0.3);
    const tgt = new THREE.Object3D();
    tgt.position.set(0, 0.8, len / 2 + 40);
    loco.add(tgt);
    this.headlight.target = tgt;
    loco.add(this.headlight);
    const coneGeo = new THREE.ConeGeometry(4.2, 34, 24, 1, true);
    coneGeo.translate(0, -17, 0);
    coneGeo.rotateX(-Math.PI / 2);
    this.cone = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({
      color: 0xffdf9e, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.cone.position.set(0, 2.05, len / 2 + 0.4);
    this.cone.rotation.x = Math.PI;
    loco.add(this.cone);
    const glowTex = glowTexture();
    const mkGlow = (color: number, scale: number) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      sp.scale.setScalar(scale);
      return sp;
    };
    this.headGlow = mkGlow(0xffe6b0, 3.2);
    this.headGlow.position.set(0, 1.95, len / 2 + 0.35);
    loco.add(this.headGlow);
    this.sidePlanes(loco, bodyLen, -2.1);
    this.addDoors(loco, len);
    this.buildCab(loco, len);
    return loco;
  }

  private buildCab(loco: THREE.Group, len: number): void {
    const cabMat = mat(0x707c88, 0.7, 0.25);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.12, 3.6), mat(0x2a2e33, 0.9, 0.1));
    floor.position.set(0, 1.18, len / 2 - 2.1);
    loco.add(floor);
    const sideGlass = new THREE.MeshPhysicalMaterial({ color: 0x7e9db3, transparent: true, opacity: 0.3, roughness: 0.04, metalness: 0, depthWrite: false, envMap: this.envTex ?? undefined, envMapIntensity: 1.6 });
    for (const sx of [-1.36, 1.36]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.55, 3.8), cabMat);
      wall.position.set(sx, 1.98, len / 2 - 2.1);
      loco.add(wall);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 0.95), sideGlass);
      glass.position.set(sx, 3.22, len / 2 - 2.1);
      glass.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
      glass.renderOrder = 5;
      loco.add(glass);
    }
    const dash = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.0, 0.55), mat(0x272c32, 0.6, 0.3));
    dash.position.set(0, 1.78, len / 2 - 1.05);
    loco.add(dash);
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(2.35, 0.62),
      new THREE.MeshStandardMaterial({ map: dashTexture(), roughness: 0.55 }),
    );
    face.position.set(0, 1.98, len / 2 - 1.34);
    face.rotation.y = Math.PI;
    loco.add(face);
    this.speedNeedle = this.needle(-0.66, 2.04, len / 2 - 1.36);
    this.powerNeedle = this.needle(0.02, 2.04, len / 2 - 1.36);
    this.brakeNeedle = this.needle(0.7, 2.04, len / 2 - 1.36);
    loco.add(this.speedNeedle, this.powerNeedle, this.brakeNeedle);
    this.brakeLever = this.lever(0xd94f3d);
    this.brakeLever.position.set(-0.55, 1.45, len / 2 - 1.85);
    this.powerLever = this.lever(0x3fae4a);
    this.powerLever.position.set(0.55, 1.45, len / 2 - 1.85);
    loco.add(this.brakeLever, this.powerLever);
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.14, 0.58, 2, 0.05), mat(0x6e2f26, 0.8, 0.05));
    seat.position.set(0.62, 1.62, len / 2 - 2.75);
    loco.add(seat);
    const back = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.85, 0.13, 2, 0.05), mat(0x6e2f26, 0.8, 0.05));
    back.position.set(0.62, 2.1, len / 2 - 3.0);
    loco.add(back);
    this.cabAnchor.position.set(0.5, 2.78, len / 2 - 3.35);
    const cabLight = new THREE.PointLight(0xffe0b8, 2.6, 5.5, 1.8);
    cabLight.position.set(0, 3.3, len / 2 - 2.2);
    loco.add(cabLight);
    loco.add(this.cabAnchor);
  }

  pose(sLoco: number): void {
    for (let i = 0; i < this.vehicles.length; i++) {
      const s = route.wrap(sLoco + this.offsets[i]);
      const p = route.posAt(s);
      const t = route.tanAt(s);
      const v = this.vehicles[i];
      v.position.set(p.x, p.y + 0.45, p.z);
      v.rotation.order = "YXZ";
      v.rotation.y = Math.atan2(t.x, t.z);
      v.rotation.x = -Math.asin(THREE.MathUtils.clamp(t.y, -1, 1));
    }
  }

  update(dt: number, v: number, power: number, brake: number, lights: boolean, doorsOpen: boolean): void {
    const spin = (v * dt) / 0.5;
    for (const w of this.wheels) w.rotation.x += spin;
    const target = doorsOpen ? 1 : 0;
    this.doorOpenAmt += (target - this.doorOpenAmt) * Math.min(1, dt * 6);
    for (const d of this.doors) {
      d.mesh.position.x = d.home.x + Math.sign(d.openX) * this.doorOpenAmt * 0.62;
      d.mesh.position.z = d.home.z + this.doorOpenAmt * 0.55;
    }
    if (this.powerLever) this.powerLever.rotation.x = -0.5 + power * 0.9;
    if (this.brakeLever) this.brakeLever.rotation.x = 0.5 - brake * 0.9;
    if (this.speedNeedle) this.speedNeedle.rotation.z = 2.1 - Math.min(1, v / 28) * 4.2;
    if (this.powerNeedle) this.powerNeedle.rotation.z = 2.1 - power * 4.2;
    if (this.brakeNeedle) this.brakeNeedle.rotation.z = 2.1 - brake * 4.2;
    if (this.headlight) {
      this.headlight.intensity = lights ? 320 : 0;
      (this.cone.material as THREE.MeshBasicMaterial).opacity = lights ? 0.09 : 0;
      (this.headGlow.material as THREE.SpriteMaterial).opacity = lights ? 0.95 : 0;
    }
  }

  get trainLength(): number {
    return 86;
  }

  cabWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.cabAnchor.getWorldPosition(out);
  }
}
