// Offline decimation of the scanned Poly Haven boulder (CC0): the source
// mesh is 66k triangles, more than the rest of the scene put together, so
// it is collapsed once here (three's SimplifyModifier, ~20s) and shipped
// small. Run from the repo root: node scripts/decimate-boulder.mjs 63000 write
// Without "write" it only reports the resulting triangle count.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { SimplifyModifier } from "three/addons/modifiers/SimplifyModifier.js";

const REMOVE = Number(process.argv[2] ?? 63000);
const WRITE = process.argv[3] === "write";
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "models", "boulder_01") + "/";
const gltf = JSON.parse(fs.readFileSync(dir + "boulder_01_1k.gltf", "utf8"));
const bin = fs.readFileSync(dir + "boulder_01.bin");
const prim = gltf.meshes[0].primitives[0];

function accessor(idx) {
  const a = gltf.accessors[idx];
  const bv = gltf.bufferViews[a.bufferView];
  const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const nComp = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const ctor = a.componentType === 5126 ? Float32Array : a.componentType === 5123 ? Uint16Array : Uint32Array;
  return new ctor(bin.buffer, bin.byteOffset + off, a.count * nComp);
}

const geo = new THREE.BufferGeometry();
geo.setAttribute("position", new THREE.BufferAttribute(accessor(prim.attributes.POSITION), 3));
geo.setAttribute("normal", new THREE.BufferAttribute(accessor(prim.attributes.NORMAL), 3));
geo.setAttribute("uv", new THREE.BufferAttribute(accessor(prim.attributes.TEXCOORD_0), 2));
geo.setIndex(new THREE.BufferAttribute(accessor(prim.indices), 1));
const srcTris = geo.index.count / 3;
if (srcTris < 10000) {
  console.log(`source already decimated (${srcTris} tris); restore the original asset from git before re-running`);
  process.exit(1);
}

const t0 = Date.now();
const out = new SimplifyModifier().modify(geo, REMOVE);
out.computeVertexNormals();
const tris = (out.index ? out.index.count : out.attributes.position.count) / 3;
console.log(`remove=${REMOVE} in ${Date.now() - t0}ms -> tris=${tris} verts=${out.attributes.position.count}`);
if (!WRITE) process.exit(0);
if (tris < 1000 || tris > 3500) {
  console.log("OUT OF TARGET RANGE, not writing");
  process.exit(1);
}

const posArr = out.attributes.position.array;
const norArr = out.attributes.normal.array;
const uvArr = out.attributes.uv.array;
const idxArr = new Uint32Array(out.index ? out.index.array : [...Array(out.attributes.position.count).keys()]);
const parts = [posArr, norArr, uvArr, idxArr].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength));
const offsets = [];
let total = 0;
for (const p of parts) { offsets.push(total); total += p.length; }
const buf = Buffer.concat(parts, total);

const posMin = [Infinity, Infinity, Infinity];
const posMax = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < posArr.length; i += 3) {
  for (let k = 0; k < 3; k++) {
    posMin[k] = Math.min(posMin[k], posArr[i + k]);
    posMax[k] = Math.max(posMax[k], posArr[i + k]);
  }
}

const newGltf = {
  asset: { version: "2.0", generator: "train-game offline decimation of Poly Haven boulder_01 (CC0)" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ name: "boulder_01", mesh: 0 }],
  meshes: [{
    name: "boulder_01",
    primitives: [{
      attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
      indices: 3,
      material: 0,
    }],
  }],
  materials: gltf.materials,
  textures: gltf.textures,
  images: gltf.images,
  samplers: gltf.samplers ?? [],
  buffers: [{ uri: "boulder_01.bin", byteLength: buf.length }],
  bufferViews: [
    { buffer: 0, byteOffset: offsets[0], byteLength: parts[0].length, target: 34962 },
    { buffer: 0, byteOffset: offsets[1], byteLength: parts[1].length, target: 34962 },
    { buffer: 0, byteOffset: offsets[2], byteLength: parts[2].length, target: 34962 },
    { buffer: 0, byteOffset: offsets[3], byteLength: parts[3].length, target: 34963 },
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: posArr.length / 3, type: "VEC3", min: posMin, max: posMax },
    { bufferView: 1, componentType: 5126, count: norArr.length / 3, type: "VEC3" },
    { bufferView: 2, componentType: 5126, count: uvArr.length / 2, type: "VEC2" },
    { bufferView: 3, componentType: 5125, count: idxArr.length, type: "SCALAR" },
  ],
};
fs.writeFileSync(dir + "boulder_01.bin", buf);
fs.writeFileSync(dir + "boulder_01_1k.gltf", JSON.stringify(newGltf));
console.log(`wrote decimated boulder: ${tris} tris, bin ${buf.length} bytes`);
