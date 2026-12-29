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
