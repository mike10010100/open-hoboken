import * as THREE from 'three';

/**
 * Procedural Hoboken Architectural Facade & Streetscape Texture / Detail Engine.
 * Generates crisp, zero-network PBR CanvasTextures tailored to Hoboken's typologies:
 *   - Historic red brick & Victorian brownstone rowhouses (arched windows, stone lintels, warm dusk glow)
 *   - Washington St mixed-use commercial storefronts (glass bays, awnings, real OSM shop fascia signs)
 *   - Modern waterfront glass-and-mullion mid/high-rises
 *   - Asphalt roadway with dashed centerline & crosswalks + concrete sidewalk pavers
 */

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function createBrickFacadeTexture({ wallHex, mortarHex, trimHex, darkWindow, dusk, storiesPerTile = 4, baysPerTile = 4, arched = false }) {
  const W = 512;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');

  // Base wall color
  ctx.fillStyle = wallHex;
  ctx.fillRect(0, 0, W, H);

  // Subtle brick courses + tonal variation
  const courseH = 8;
  const brickW = 24;
  ctx.fillStyle = mortarHex;
  for (let y = 0; y < H; y += courseH) {
    ctx.fillRect(0, y, W, 1.2);
    const offset = ((y / courseH) % 2) * (brickW * 0.5);
    for (let x = -brickW; x < W + brickW; x += brickW) {
      ctx.fillRect(x + offset, y, 1.2, courseH);
      // Slight per-brick shade variation
      const hash = ((Math.imul((x + 99) | 0, 374761393) ^ Math.imul((y + 17) | 0, 668265263)) >>> 0) % 100;
      if (hash < 28) {
        ctx.fillStyle = 'rgba(0,0,0,0.065)';
        ctx.fillRect(x + offset + 1.2, y + 1.2, brickW - 1.5, courseH - 1.5);
        ctx.fillStyle = mortarHex;
      } else if (hash > 82) {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x + offset + 1.2, y + 1.2, brickW - 1.5, courseH - 1.5);
        ctx.fillStyle = mortarHex;
      }
    }
  }

  // Horizontal stringcourse belt lines & top cornice shadow
  const storyH = H / storiesPerTile;
  const bayW = W / baysPerTile;

  for (let s = 0; s < storiesPerTile; s++) {
    const sy = s * storyH;
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(0, sy, W, 3);

    for (let b = 0; b < baysPerTile; b++) {
      const bx = b * bayW;
      const winW = bayW * 0.44;
      const winH = storyH * 0.58;
      const wx = bx + (bayW - winW) * 0.5;
      const wy = sy + storyH * 0.22;

      // Stone lintel / arch header
      ctx.fillStyle = trimHex;
      if (arched) {
        ctx.beginPath();
        ctx.arc(wx + winW * 0.5, wy + winW * 0.28, winW * 0.56, Math.PI, 0);
        ctx.fill();
      } else {
        ctx.fillRect(wx - 6, wy - 10, winW + 12, 11);
      }

      // Deep recessed window frame
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(wx - 2, wy - 2, winW + 4, winH + 4);

      // Glazing (warm glowing interior windows in dusk mode, crisp sky reflection in day mode)
      const litHash = ((s * 31 + b * 17) * 2654435761) >>> 24;
      const isLit = dusk && litHash > 110;
      if (isLit) {
        const grad = ctx.createLinearGradient(wx, wy, wx, wy + winH);
        grad.addColorStop(0, '#fef08a');
        grad.addColorStop(0.65, '#f59e0b');
        grad.addColorStop(1, '#b45309');
        ctx.fillStyle = grad;
      } else {
        const grad = ctx.createLinearGradient(wx, wy, wx + winW, wy + winH);
        grad.addColorStop(0, darkWindow ? '#1e3a5f' : '#476582');
        grad.addColorStop(0.5, darkWindow ? '#172554' : '#2c4259');
        grad.addColorStop(1, '#0f172a');
        ctx.fillStyle = grad;
      }
      ctx.fillRect(wx, wy, winW, winH);

      // Double-hung sash mullions
      ctx.fillStyle = trimHex;
      ctx.fillRect(wx, wy + winH * 0.48, winW, 3);
      ctx.fillRect(wx + winW * 0.48, wy, 2, winH);

      // Projecting stone sill + shadow under sill
      ctx.fillStyle = trimHex;
      ctx.fillRect(wx - 5, wy + winH + 1, winW + 10, 7);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(wx - 4, wy + winH + 8, winW + 8, 4);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function createModernGlassTexture({ dusk }) {
  const W = 512;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');

  // Aluminum curtain-wall frame
  ctx.fillStyle = '#334155';
  ctx.fillRect(0, 0, W, H);

  const floors = 4;
  const cols = 6;
  const fh = H / floors;
  const cw = W / cols;

  for (let f = 0; f < floors; f++) {
    const fy = f * fh;
    // Spandrel panel band
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, fy, W, fh * 0.24);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(0, fy + fh * 0.24, W, 3);

    for (let col = 0; col < cols; col++) {
      const x = col * cw + 4;
      const y = fy + fh * 0.27;
      const gw = cw - 8;
      const gh = fh * 0.68;

      const litHash = ((f * 53 + col * 29) * 2654435761) >>> 24;
      if (dusk && litHash > 125) {
        const g = ctx.createLinearGradient(x, y, x, y + gh);
        g.addColorStop(0, '#fef9c3');
        g.addColorStop(1, '#d97706');
        ctx.fillStyle = g;
      } else {
        const g = ctx.createLinearGradient(x, y, x + gw, y + gh);
        g.addColorStop(0, dusk ? '#1e293b' : '#7dd3fc');
        g.addColorStop(0.45, dusk ? '#0f172a' : '#38bdf8');
        g.addColorStop(1, '#1e3a5f');
        ctx.fillStyle = g;
      }
      ctx.fillRect(x, y, gw, gh);

      // Subtle diagonal reflection sheen
      if (!dusk) {
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + gw * 0.45, y);
        ctx.lineTo(x, y + gh * 0.55);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function createRoadAsphaltTexture() {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2d333d';
  ctx.fillRect(0, 0, W, H);
  // Subtle aggregate grain
  for (let i = 0; i < 4500; i++) {
    const x = (Math.imul(i, 73856093) >>> 0) % W;
    const y = (Math.imul(i, 19349663) >>> 0) % H;
    const v = 35 + ((i * 13) % 28);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // Subtle tire wear tracks & dashed center yellow line
  ctx.fillStyle = 'rgba(20,24,30,0.28)';
  ctx.fillRect(W * 0.22, 0, W * 0.16, H);
  ctx.fillRect(W * 0.62, 0, W * 0.16, H);
  ctx.fillStyle = '#d97706';
  ctx.fillRect(W * 0.485, 16, 4, 96);
  ctx.fillRect(W * 0.505, 16, 4, 96);
  // Crisp white curb shoulder strips
  ctx.fillStyle = 'rgba(226,232,240,0.45)';
  ctx.fillRect(6, 0, 3, H);
  ctx.fillRect(W - 9, 0, 3, H);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function createSidewalkTexture() {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#9ea6b2';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2000; i++) {
    const x = (Math.imul(i, 48611) >>> 0) % W;
    const y = (Math.imul(i, 97213) >>> 0) % H;
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.strokeStyle = 'rgba(51,65,85,0.45)';
  ctx.lineWidth = 2;
  for (let y = 0; y < H; y += 64) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  for (let x = 0; x < W; x += 64) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createStorefrontSignTexture(title, bgHex = '#1e293b', textHex = '#f8fafc') {
  const W = 512;
  const H = 112;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 5;
  ctx.strokeRect(5, 5, W - 10, H - 10);
  ctx.fillStyle = textHex;
  ctx.font = '700 38px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const clean = title.replace(/\s*\([^)]*\)\s*$/, '').slice(0, 26);
  ctx.fillText(clean, W / 2, H / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildFacadeLibrary(dusk = false) {
  return {
    redBrick: new THREE.MeshStandardMaterial({
      map: createBrickFacadeTexture({ wallHex: '#8c4435', mortarHex: '#b89f8d', trimHex: '#d6cbb9', darkWindow: true, dusk, arched: true }),
      roughness: 0.88,
      metalness: 0.04,
    }),
    brownstone: new THREE.MeshStandardMaterial({
      map: createBrickFacadeTexture({ wallHex: '#6e5246', mortarHex: '#523b32', trimHex: '#8d6e60', darkWindow: true, dusk, arched: true }),
      roughness: 0.90,
      metalness: 0.03,
    }),
    warmLimestone: new THREE.MeshStandardMaterial({
      map: createBrickFacadeTexture({ wallHex: '#c2b59f', mortarHex: '#9c8f7a', trimHex: '#e6dec8', darkWindow: false, dusk, arched: false }),
      roughness: 0.85,
      metalness: 0.04,
    }),
    paintedBrick: new THREE.MeshStandardMaterial({
      map: createBrickFacadeTexture({ wallHex: '#6d7b74', mortarHex: '#57645e', trimHex: '#d8ded9', darkWindow: true, dusk, arched: false }),
      roughness: 0.86,
      metalness: 0.04,
    }),
    modernGlass: new THREE.MeshStandardMaterial({
      map: createModernGlassTexture({ dusk }),
      roughness: 0.25,
      metalness: 0.45,
    }),
    civicStone: new THREE.MeshStandardMaterial({
      map: createBrickFacadeTexture({ wallHex: '#a39586', mortarHex: '#7d7063', trimHex: '#e2d9cd', darkWindow: false, dusk, arched: true }),
      roughness: 0.82,
      metalness: 0.06,
    }),
    asphalt: new THREE.MeshStandardMaterial({
      map: createRoadAsphaltTexture(),
      roughness: 0.92,
      metalness: 0.04,
      transparent: true,
      opacity: 1.0,
    }),
    sidewalk: new THREE.MeshStandardMaterial({
      map: createSidewalkTexture(),
      roughness: 0.92,
      metalness: 0.02,
    }),
  };
}

/** Choose deterministic Hoboken architectural facade material key for a building record. */
export function pickFacadeKey(b, idx) {
  if (b.h >= 82 || (b.yr && b.yr >= 1998)) return 'modernGlass';
  if (b.cls === '15A' || b.cls === '15B' || b.cls === '15C' || b.cls === '15D') return 'civicStone';
  const hash = ((idx * 2654435761) >>> 24) % 10;
  if (b.hd || (b.yr && b.yr < 1925)) {
    if (hash < 4) return 'redBrick';
    if (hash < 7) return 'brownstone';
    if (hash < 9) return 'warmLimestone';
    return 'paintedBrick';
  }
  if (hash < 4) return 'warmLimestone';
  if (hash < 7) return 'redBrick';
  return 'paintedBrick';
}

export const AWNING_COLORS = ['#7f1d1d', '#14532d', '#1e3a8a', '#78350f', '#3f3f46', '#0f766e'];
