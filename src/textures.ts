import * as THREE from "three";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  return [c, g];
}

function tex(c: HTMLCanvasElement, rx = 1, ry = 1): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function groundTexture(): THREE.Texture {
  const [c, g] = canvas(512, 512);
  const rnd = mulberry32(7);
  g.fillStyle = "#66894a"; g.fillRect(0, 0, 512, 512);
  const cols = ["#5e8f47", "#7aa75a", "#557f42", "#8aa860", "#77603f"];
  for (let i = 0; i < 5200; i++) {
    g.fillStyle = cols[(rnd() * cols.length) | 0];
    g.globalAlpha = 0.06 + rnd() * 0.16;
    const w = 4 + rnd() * 20;
    g.beginPath();
    g.ellipse(rnd() * 512, rnd() * 512, w, w * (0.4 + rnd() * 0.6), rnd() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  return tex(c, 80, 80);
}

export function ballastTexture(): THREE.Texture {
  const [c, g] = canvas(256, 256);
  const rnd = mulberry32(11);
  g.fillStyle = "#6e6a63"; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5200; i++) {
    const v = 86 + rnd() * 60;
    g.fillStyle = `rgb(${v | 0},${(v * 0.97) | 0},${(v * 0.9) | 0})`;
    g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 4, 2 + rnd() * 3);
  }
  return tex(c, 1, 220);
}

export function concreteTexture(): THREE.Texture {
  const [c, g] = canvas(256, 256);
  const rnd = mulberry32(23);
  g.fillStyle = "#4a5058"; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1600; i++) {
    g.fillStyle = rnd() > 0.5 ? "#41474f" : "#565d66";
    g.globalAlpha = 0.3 + rnd() * 0.4;
    g.fillRect(rnd() * 256, rnd() * 256, 3 + rnd() * 16, 2 + rnd() * 5);
  }
  g.globalAlpha = 1;
  g.fillStyle = "rgba(20,22,26,0.55)";
  g.fillRect(0, 0, 256, 10); g.fillRect(0, 246, 256, 10);
  return tex(c, 14, 1);
}

export function brickTexture(base = "#9a5a44"): THREE.Texture {
  const [c, g] = canvas(256, 256);
  const rnd = mulberry32(31);
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  const bh = 16, bw = 52;
  for (let y = 0; y < 256 / bh; y++) {
    for (let x = -1; x < 256 / bw + 1; x++) {
      const off = y % 2 ? bw / 2 : 0;
      const v = 0.82 + rnd() * 0.36;
      g.fillStyle = shade(base, v);
      g.fillRect(x * bw + off + 2, y * bh + 2, bw - 4, bh - 4);
    }
  }
  return tex(c, 2, 1);
}

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, ((n >> 16) & 255) * f) | 0;
  const gg = Math.min(255, ((n >> 8) & 255) * f) | 0;
  const b = Math.min(255, (n & 255) * f) | 0;
  return `rgb(${r},${gg},${b})`;
}

export function trainSideTexture(livery: string): THREE.Texture {
  const [c, g] = canvas(1024, 192);
  g.fillStyle = livery; g.fillRect(0, 0, 1024, 192);
  g.fillStyle = "rgba(232,179,58,0.95)"; g.fillRect(0, 128, 1024, 10);
  g.fillStyle = "#e8e2d2"; g.fillRect(0, 30, 1024, 74);
  for (let i = 0; i < 8; i++) {
    const x = 24 + i * 124;
    const grad = g.createLinearGradient(x, 38, x, 96);
    grad.addColorStop(0, "#2c3e4e"); grad.addColorStop(0.5, "#16222d"); grad.addColorStop(1, "#0d161f");
    g.fillStyle = grad; g.fillRect(x, 38, 92, 58);
    g.fillStyle = "rgba(255,255,255,0.20)"; g.fillRect(x + 6, 42, 26, 12);
    if (i % 3 === 1) { g.fillStyle = "rgba(255,196,110,0.35)"; g.fillRect(x + 3, 41, 86, 52); }
  }
  const rnd = mulberry32(41);
  g.globalAlpha = 0.16;
  for (let i = 0; i < 300; i++) {
    g.fillStyle = rnd() > 0.5 ? "#000" : "#fff";
    g.fillRect(rnd() * 1024, rnd() * 192, 2, 2);
  }
  g.globalAlpha = 1;
  return tex(c, 1, 1);
}

export function houseTexture(base: string, seed: number): THREE.Texture {
  const [c, g] = canvas(256, 256);
  const rnd = mulberry32(seed);
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = rnd() > 0.5 ? "rgba(0,0,0,0.10)" : "rgba(255,255,255,0.08)";
    g.fillRect(rnd() * 256, rnd() * 256, 3, 3);
  }
  for (let r = 0; r < 2; r++) {
    for (let col = 0; col < 3; col++) {
      const x = 28 + col * 76, y = 36 + r * 104;
      g.fillStyle = "#2e2a24"; g.fillRect(x - 4, y - 4, 52, 68);
      g.fillStyle = rnd() > 0.72 ? "#7d5a34" : "#33424f";
      g.fillRect(x, y, 44, 60);
      g.fillStyle = "rgba(255,255,255,0.22)"; g.fillRect(x + 4, y + 4, 16, 20);
    }
  }
  return tex(c, 1, 1);
}

export function skylineTexture(seed: number): THREE.Texture {
  const [c, g] = canvas(128, 256);
  const rnd = mulberry32(seed);
  g.fillStyle = "#3c4654"; g.fillRect(0, 0, 128, 256);
  for (let y = 6; y < 250; y += 12) {
    for (let x = 6; x < 122; x += 11) {
      g.fillStyle = rnd() > 0.45 ? "rgba(255,214,140,0.85)" : "rgba(160,180,200,0.5)";
      if (rnd() > 0.25) g.fillRect(x, y, 6, 7);
    }
  }
  return tex(c, 1, 1);
}

export function signTexture(text: string, bg: string): THREE.Texture {
  const [c, g] = canvas(512, 128);
  g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
  g.strokeStyle = "rgba(255,255,255,0.85)"; g.lineWidth = 6;
  g.strokeRect(8, 8, 496, 112);
  g.fillStyle = "#ffffff";
  g.font = "bold 58px system-ui, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, 256, 68);
  return tex(c, 1, 1);
}

// Roundel speed-limit sign face (Phase 2b2): white disc, red ring,
// bold black number. Transparent corners; plane geometry shows it.
export function speedSignTexture(text: string): THREE.Texture {
  const [c, g] = canvas(256, 256);
  g.clearRect(0, 0, 256, 256);
  g.beginPath(); g.arc(128, 128, 122, 0, Math.PI * 2);
  g.fillStyle = "#f4f6f8"; g.fill();
  g.lineWidth = 26; g.strokeStyle = "#c1271e"; g.stroke();
  g.fillStyle = "#14171a";
  g.font = "900 104px system-ui, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, 128, 134);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function glowTexture(): THREE.Texture {
  const [c, g] = canvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
}

// Waterfall face (Phase 3c): transparent canvas of vertical
// white/blue streaks over a soft blue wash, faded at the edges.
export function waterfallTexture(): THREE.Texture {
  const [c, g] = canvas(128, 256);
  const rnd = mulberry32(555385);
  g.clearRect(0, 0, 128, 256);
  const wash = g.createLinearGradient(0, 0, 0, 256);
  wash.addColorStop(0, "rgba(190,220,245,0.55)");
  wash.addColorStop(0.7, "rgba(220,240,252,0.75)");
  wash.addColorStop(1, "rgba(245,252,255,0.9)");
  g.fillStyle = wash;
  g.fillRect(14, 0, 100, 256);
  for (let i = 0; i < 110; i++) {
    const x = 14 + rnd() * 100;
    const w = 0.8 + rnd() * 2.6;
    const a = 0.25 + rnd() * 0.65;
    const blue = rnd() > 0.45;
    g.strokeStyle = blue ? `rgba(130,185,235,${a.toFixed(2)})` : `rgba(255,255,255,${a.toFixed(2)})`;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, -4);
    g.lineTo(x + (rnd() - 0.5) * 5, 130 + rnd() * 60);
    g.lineTo(x + (rnd() - 0.5) * 7, 260);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function cloudTexture(seed: number): THREE.Texture {
  const [c, g] = canvas(256, 128);
  const rnd = mulberry32(seed);
  for (let i = 0; i < 26; i++) {
    const x = 40 + rnd() * 176, y = 44 + rnd() * 44, r = 16 + rnd() * 30;
    const grad = g.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, "rgba(255,255,255,0.75)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  return new THREE.CanvasTexture(c);
}

export function dashTexture(): THREE.Texture {
  const [c, g] = canvas(512, 160);
  g.fillStyle = "#23272c"; g.fillRect(0, 0, 512, 160);
  g.fillStyle = "#39414a"; g.fillRect(0, 0, 512, 26);
  const gauge = (x: number, r: number, label: string, col: string) => {
    g.strokeStyle = "#cfd6dd"; g.lineWidth = 4;
    g.beginPath(); g.arc(x, 92, r, Math.PI * 0.9, Math.PI * 2.1); g.stroke();
    g.fillStyle = col; g.font = "bold 20px system-ui"; g.textAlign = "center";
    g.fillText(label, x, 92 + r + 26);
  };
  gauge(90, 44, "SPEED", "#7fd4ff");
  gauge(250, 44, "POWER", "#8fe388");
  gauge(410, 44, "BRAKE", "#ff9a8a");
  return tex(c, 1, 1);
}

export function leafTexture(): THREE.Texture {
  const [c, g] = canvas(256, 256);
  const rnd = mulberry32(77);
  g.fillStyle = "#3d5c2e";
  g.fillRect(0, 0, 256, 256);
  const greens = ["#2f4d24", "#4a7038", "#557f42", "#3d6034", "#678c4a", "#243d1d"];
  for (let i = 0; i < 5200; i++) {
    g.fillStyle = greens[(rnd() * greens.length) | 0];
    g.globalAlpha = 0.55 + rnd() * 0.45;
    const x = rnd() * 256;
    const y = rnd() * 256;
    const w = 3 + rnd() * 7;
    g.save();
    g.translate(x, y);
    g.rotate(rnd() * Math.PI);
    g.beginPath();
    g.ellipse(0, 0, w, w * 0.45, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.globalAlpha = 1;
  return tex(c, 3, 3);
}

export function grassBladeTexture(): THREE.Texture {
  const [c, g] = canvas(128, 128);
  const rnd = mulberry32(31);
  g.clearRect(0, 0, 128, 128);
  const greens = ["#4a7038", "#5e8f47", "#3d6034", "#678c4a", "#7aa75a"];
  for (let i = 0; i < 46; i++) {
    const x0 = 8 + rnd() * 112;
    const lean = (rnd() - 0.5) * 36;
    const h = 52 + rnd() * 68;
    g.fillStyle = greens[(rnd() * greens.length) | 0];
    g.beginPath();
    g.moveTo(x0 - 2.2, 128);
    g.quadraticCurveTo(x0 - 1 + lean * 0.4, 128 - h * 0.6, x0 + lean, 128 - h);
    g.quadraticCurveTo(x0 + 1 + lean * 0.4, 128 - h * 0.6, x0 + 2.2, 128);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// 2048x512 transparent livery decal: cream window band, waist stripe, panel
// seams, door outlines, grime. Real glass geometry sits over the band.
// body/stripe default to the Classic Teal colours so a default call draws
// exactly the original texture.
export function trainDecalTexture(body = "#14555a", stripe = "#e8b33a"): THREE.Texture {
  const [c, g] = canvas(2048, 512);
  const rnd = mulberry32(515);
  g.clearRect(0, 0, 2048, 512);
  // cream band behind windows (canvas y 90..300 of 512 -> side plane middle-upper)
  g.fillStyle = "#e8e2d2";
  g.fillRect(0, 92, 2048, 208);
  g.fillStyle = body;
  g.fillRect(0, 300, 2048, 26);
  g.fillStyle = stripe;
  g.fillRect(0, 326, 2048, 7);
  // panel seams every ~2.5 m (128 px)
  g.fillStyle = "rgba(10,14,18,0.35)";
  for (let x = 64; x < 2048; x += 128) g.fillRect(x, 60, 3, 420);
  // door outlines at door centres (canvas x maps -10.1..10.1 m to 0..2048)
  const doorX = (z: number) => ((z + 10.1) / 20.2) * 2048;
  g.strokeStyle = "rgba(10,14,18,0.55)";
  g.lineWidth = 4;
  for (const dz of [-5.4, 5.4]) {
    const cx = doorX(dz);
    g.strokeRect(cx - 66, 118, 132, 300);
    g.fillStyle = "rgba(10,14,18,0.6)";
    g.fillRect(cx + 44, 250, 10, 26);
    g.fillStyle = "rgba(10,14,18,0.55)";
  }
  // window frames (dark surrounds; glossy glass geometry overlays centres)
  g.fillStyle = "#151a1f";
  const winZ = [-8.7, -7.0, -3.9, -2.2, -0.5, 1.2, 2.9, 7.0, 8.7];
  for (const z of winZ) {
    const cx = doorX(z);
    g.fillRect(cx - 78, 128, 156, 120);
  }
  // grime: streaks below windows, splash gradient at skirt
  for (let i = 0; i < 260; i++) {
    g.fillStyle = rnd() > 0.5 ? "rgba(20,24,20,0.16)" : "rgba(40,38,30,0.14)";
    const x = rnd() * 2048;
    const y = 250 + rnd() * 60;
    g.fillRect(x, y, 2 + rnd() * 3, 30 + rnd() * 90);
  }
  const grad = g.createLinearGradient(0, 400, 0, 512);
  grad.addColorStop(0, "rgba(38,36,30,0)");
  grad.addColorStop(1, "rgba(38,36,30,0.55)");
  g.fillStyle = grad;
  g.fillRect(0, 400, 2048, 112);
  // soot under roof edge
  const soot = g.createLinearGradient(0, 0, 0, 90);
  soot.addColorStop(0, "rgba(24,26,28,0.5)");
  soot.addColorStop(1, "rgba(24,26,28,0)");
  g.fillStyle = soot;
  g.fillRect(0, 0, 2048, 90);
  const t = tex(c, 1, 1);
  t.anisotropy = 8;
  return t;
}

export function awsTexture(): THREE.Texture {
  const [c, g] = canvas(128, 128);
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 ? "#151515" : "#f2c418";
    g.beginPath();
    g.moveTo(64, 64);
    g.arc(64, 64, 62, (i * Math.PI) / 4, ((i + 1) * Math.PI) / 4);
    g.fill();
  }
  return tex(c, 1, 1);
}

export function cctvTexture(): THREE.Texture {
  const [c, g] = canvas(256, 160);
  const grad = g.createLinearGradient(0, 0, 0, 160);
  grad.addColorStop(0, "#8fb6cc");
  grad.addColorStop(0.55, "#5d7d8f");
  grad.addColorStop(0.56, "#3c4654");
  grad.addColorStop(1, "#2c333d");
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 160);
  g.fillStyle = "rgba(240,244,248,0.9)";
  g.font = "bold 20px system-ui";
  g.fillText("DOORS", 14, 30);
  g.fillStyle = "rgba(255,220,120,0.95)";
  g.fillRect(0, 148, 256, 6);
  return tex(c, 1, 1);
}

export function leafCardTexture(): THREE.Texture {
  const [c, g] = canvas(256, 256);
  const rnd = mulberry32(2027);
  g.clearRect(0, 0, 256, 256);
  const greens = ["#2f4d24", "#4a7038", "#557f42", "#3d6034", "#678c4a", "#86a860", "#243d1d"];
  // branch strokes from bottom centre
  g.strokeStyle = "rgba(74,58,40,0.85)";
  g.lineWidth = 4;
  for (let i = 0; i < 7; i++) {
    g.beginPath();
    g.moveTo(128, 256);
    const ex = 40 + rnd() * 176;
    const ey = 60 + rnd() * 110;
    g.quadraticCurveTo(128 + (ex - 128) * 0.3, 190, ex, ey);
    g.stroke();
  }
  for (let i = 0; i < 900; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.pow(rnd(), 0.6) * 118;
    const x = 128 + Math.cos(a) * r;
    const y = 128 + Math.sin(a) * r * 0.92;
    if (y > 252) continue;
    g.fillStyle = greens[(rnd() * greens.length) | 0];
    g.globalAlpha = 0.75 + rnd() * 0.25;
    const w = 4 + rnd() * 9;
    g.save();
    g.translate(x, y);
    g.rotate(rnd() * Math.PI);
    g.beginPath();
    g.ellipse(0, 0, w, w * 0.45, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.globalAlpha = 1;
  const t2 = new THREE.CanvasTexture(c);
  t2.colorSpace = THREE.SRGBColorSpace;
  t2.anisotropy = 4;
  return t2;
}

export function crossingMarkingTexture(): THREE.Texture {
  const [c, g] = canvas(256, 256);
  g.clearRect(0, 0, 256, 256);
  g.strokeStyle = "rgba(232,197,58,0.9)";
  g.lineWidth = 10;
  for (let x = -256; x < 512; x += 42) {
    g.beginPath(); g.moveTo(x, 256); g.lineTo(x + 256, 0); g.stroke();
    g.beginPath(); g.moveTo(x + 256, 256); g.lineTo(x, 0); g.stroke();
  }
  return tex(c, 1, 1);
}
