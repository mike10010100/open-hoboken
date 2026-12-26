import * as THREE from 'three';

/**
 * Bespoke Illustrated 3D Hero Landmarks for Open Hoboken (`heroLandmarks.js`).
 *
 * Coordinate convention:
 *   Data (x, y, z) = EPSG:3424 local feet relative to ORIGIN (East, North, NAVD88 ft)
 *   Three.js (X, Y, Z) = (x, z, -y)
 *   In Three.js XZ, data vector (dx, dy) aligns with local +X when rotation.y = Math.atan2(dy, dx).
 *
 * Provenance contract:
 *   All bespoke architectural detail is tagged `provenance = 'illustrated_hero'` and anchored
 *   to measured municipal GIS footprints / USGS LiDAR elevations without altering `buildings.json`.
 */

export const HERO_LANDMARK_IDS = new Set([
  'hob-3087', // Hoboken Terminal
  'hob-168',  // 1883 Hoboken City Hall
  'hob-1746', // Edwin A. Stevens Hall
  'osm-96',   // Pier A East Gazebo
  'hob-3155', // Maxwell Place (1100 Maxwell Ln)
  'hob-3156',
  'hob-3157',
  'hob-3159', // Maxwell Place (1125 Maxwell Ln)
  'hob-3160',
  'hob-3161',
  'hob-3162', // Maxwell Place (1025 Maxwell Ln)
]);

const PIER_A_EAST_CENTROID = { x: 2236.1, y: -3463.2 };

export function isPierAEastGazebo(b) {
  if (!b) return false;
  if (b.id === 'osm-96' || b.bl === '231.05-3.02') return true;
  if (b.cx != null && b.cy != null) {
    return Math.hypot(b.cx - PIER_A_EAST_CENTROID.x, b.cy - PIER_A_EAST_CENTROID.y) <= 40;
  }
  return false;
}

export function getHeroLandmarkMeta(b) {
  if (!b) return null;
  if (b.id === 'hob-3087') {
    return {
      key: 'terminal',
      title: 'Hoboken Terminal & Bush Train Shed',
      summary: 'Beaux-Arts copper-clad ferry headhouse, reconstructed 225-ft clock tower, and vaulted steel-and-glass Bush train shed over the NJT rail yard.',
      provenance: 'illustrated_hero',
    };
  }
  if (b.id === 'hob-168') {
    return {
      key: 'city_hall',
      title: '1883 Hoboken City Hall',
      summary: 'Second Empire H-plan brick & rusticated stone civic hall with slate mansard roof, dormer gables, and central tiered clock cupola.',
      provenance: 'illustrated_hero',
    };
  }
  if (b.id === 'hob-1746') {
    return {
      key: 'stevens_hall',
      title: 'Edwin A. Stevens Hall & DeBaun Auditorium',
      summary: 'Neo-Gothic buff stone campus hall with steep slate gables, pointed lancet arcades, and central spire entrance tower.',
      provenance: 'illustrated_hero',
    };
  }
  if (isPierAEastGazebo(b)) {
    return {
      key: 'pier_a',
      title: 'Pier A East Gazebo & Promenade Pavilions',
      summary: 'Open-air waterfront colonnade rotunda with tiered copper hip roof and cupola, paired with the four Pier A promenade pavilions.',
      provenance: 'illustrated_hero',
    };
  }
  if (
    b.id === 'hob-3155' || b.id === 'hob-3156' || b.id === 'hob-3157' ||
    b.id === 'hob-3159' || b.id === 'hob-3160' || b.id === 'hob-3161' || b.id === 'hob-3162'
  ) {
    return {
      key: 'maxwell_place',
      title: 'Maxwell Place Waterfront Complex',
      summary: 'Terracotta-brick and glass waterfront massing with horizontal slab bands, riverfront balconies, and stepped penthouse pergolas.',
      provenance: 'illustrated_hero',
    };
  }
  return null;
}

export function isHeroLandmark(b) {
  return Boolean(b && (HERO_LANDMARK_IDS.has(b.id) || isPierAEastGazebo(b)));
}

function signedArea2D(ring) {
  let a = 0;
  const n = ring.length >> 1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1];
  }
  return a * 0.5;
}

function ringToCCWVec2(ring) {
  const n = ring.length >> 1;
  const pts = [];
  if (signedArea2D(ring) < 0) {
    for (let i = n - 1; i >= 0; i--) pts.push(new THREE.Vector2(ring[i * 2], ring[i * 2 + 1]));
  } else {
    for (let i = 0; i < n; i++) pts.push(new THREE.Vector2(ring[i * 2], ring[i * 2 + 1]));
  }
  return pts;
}

function pointInPoly2D(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Extrude a closed data-space ring `r` from `yBase` to `yTop` in Three.js `(X, Y, Z) = (x, z, -y)`
 * with explicit wall and roof BufferGeometries (no ExtrudeGeometry mirror quirks).
 */
function buildFootprintVolumeGeos(ring, yBase, yTop, scaleInset = 1.0, cx = 0, cy = 0) {
  let pts = ringToCCWVec2(ring);
  if (scaleInset !== 1.0) {
    pts = pts.map((p) => new THREE.Vector2(cx + (p.x - cx) * scaleInset, cy + (p.y - cy) * scaleInset));
  }
  const wPos = [];
  const wNorm = [];
  const rPos = [];
  const rNorm = [];

  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % pts.length];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.05) continue;
    const nx = dy / len;
    const nz = dx / len;
    wPos.push(
      p0.x, yBase, -p0.y, p1.x, yBase, -p1.y, p1.x, yTop, -p1.y,
      p0.x, yBase, -p0.y, p1.x, yTop, -p1.y, p0.x, yTop, -p0.y
    );
    for (let k = 0; k < 6; k++) wNorm.push(nx, 0, nz);
  }

  const tris = THREE.ShapeUtils.triangulateShape(pts, []);
  for (let t = 0; t < tris.length; t++) {
    const [i0, i1, i2] = tris[t];
    const a = pts[i0], b2 = pts[i1], c = pts[i2];
    const ax = a.x, az = -a.y;
    const bx = b2.x, bz = -b2.y;
    const cx2 = c.x, cz = -c.y;
    const ny = (bz - az) * (cx2 - ax) - (bx - ax) * (cz - az);
    if (ny >= 0) {
      rPos.push(ax, yTop, az, bx, yTop, bz, cx2, yTop, cz);
    } else {
      rPos.push(ax, yTop, az, cx2, yTop, cz, bx, yTop, bz);
    }
    rNorm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  }

  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
  wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));

  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(rNorm, 3));

  return { wallGeo, roofGeo, pts };
}

function createClockFaceTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fef9e7';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.47, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#3b6e5e';
  ctx.stroke();

  ctx.strokeStyle = '#1e293b';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.lineWidth = i % 3 === 0 ? 7 : 4;
    ctx.beginPath();
    ctx.moveTo(S / 2 + Math.sin(a) * S * 0.34, S / 2 - Math.cos(a) * S * 0.34);
    ctx.lineTo(S / 2 + Math.sin(a) * S * 0.42, S / 2 - Math.cos(a) * S * 0.42);
    ctx.stroke();
  }
  // Classic 10:10 clock hands
  ctx.lineCap = 'round';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(S / 2, S / 2);
  ctx.lineTo(S / 2 - S * 0.21, S / 2 - S * 0.12);
  ctx.stroke();
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(S / 2, S / 2);
  ctx.lineTo(S / 2 + S * 0.28, S / 2 - S * 0.16);
  ctx.stroke();
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, 10, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildHeroLandmarks(buildings, { dusk = false } = {}) {
  const group = new THREE.Group();
  group.name = 'HeroLandmarks';
  const pickables = [];
  const trackedMats = []; // { mat, role, baseColor, baseEmissive, baseEmissiveInt, baseOpacity, baseTransparent }

  const registerMat = (mat, role = 'arch') => {
    trackedMats.push({
      mat,
      role,
      baseColor: mat.color.clone(),
      baseEmissive: mat.emissive ? mat.emissive.clone() : new THREE.Color(0x000000),
      baseEmissiveInt: mat.emissiveIntensity ?? 0,
      baseOpacity: mat.opacity ?? 1.0,
      baseTransparent: Boolean(mat.transparent),
      baseDepthWrite: mat.depthWrite !== false,
    });
    return mat;
  };

  const makeMat = (opts, role = 'arch') => registerMat(new THREE.MeshStandardMaterial(opts), role);

  // Shared Architectural Material Palette
  const mats = {
    limestone: makeMat({ color: '#cfc3ae', roughness: 0.84, metalness: 0.04, side: THREE.DoubleSide }, 'wall'),
    warmStone: makeMat({ color: '#b4a38d', roughness: 0.85, metalness: 0.04, side: THREE.DoubleSide }, 'wall'),
    brownstone: makeMat({ color: '#9c8470', roughness: 0.88, metalness: 0.04, side: THREE.DoubleSide }, 'wall'),
    redBrick: makeMat({ color: '#94483a', roughness: 0.86, metalness: 0.04, side: THREE.DoubleSide }, 'wall'),
    terracotta: makeMat({ color: '#a55340', roughness: 0.82, metalness: 0.06, side: THREE.DoubleSide }, 'wall'),
    slabCream: makeMat({ color: '#ded4c3', roughness: 0.78, metalness: 0.06 }, 'trim'),
    copperLight: makeMat({ color: '#4d8b78', roughness: 0.56, metalness: 0.24, side: THREE.DoubleSide }, 'roof'),
    copperDark: makeMat({ color: '#3b6e5e', roughness: 0.62, metalness: 0.22, side: THREE.DoubleSide }, 'roof'),
    slate: makeMat({ color: '#3b4252', roughness: 0.78, metalness: 0.08, side: THREE.DoubleSide }, 'roof'),
    darkIron: makeMat({ color: '#27303f', roughness: 0.48, metalness: 0.58 }, 'trim'),
    whiteCol: makeMat({ color: '#e5e7eb', roughness: 0.55, metalness: 0.12 }, 'trim'),
    granite: makeMat({ color: '#6b7280', roughness: 0.88, metalness: 0.05 }, 'trim'),
    timber: makeMat({ color: '#7c5c43', roughness: 0.88, metalness: 0.03 }, 'trim'),
    goldFinial: makeMat({ color: '#d4a64a', roughness: 0.35, metalness: 0.72 }, 'trim'),
    skylightGlass: makeMat({
      color: '#93c5fd',
      emissive: '#1e3a5f',
      emissiveIntensity: 0.16,
      roughness: 0.22,
      metalness: 0.35,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    }, 'skylight'),
    modernGlass: makeMat({
      color: '#3b698a',
      emissive: '#0c233a',
      emissiveIntensity: 0.14,
      roughness: 0.2,
      metalness: 0.5,
    }, 'window'),
    warmGlow: makeMat({
      color: '#3b526b',
      emissive: '#0c1f33',
      emissiveIntensity: 0.12,
      roughness: 0.25,
      metalness: 0.3,
    }, 'window'),
    clockFace: makeMat({
      map: createClockFaceTexture(),
      color: '#ffffff',
      emissive: '#fef3c7',
      emissiveIntensity: 0.35,
      roughness: 0.35,
    }, 'clock'),
  };

  // Resolve building objects & indices from buildings.json
  const byId = new Map();
  let pierAEastEntry = null;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (HERO_LANDMARK_IDS.has(b.id)) byId.set(b.id, { b, bIdx: i });
    if (!pierAEastEntry && isPierAEastGazebo(b)) pierAEastEntry = { b, bIdx: i };
  }

  const tagPickable = (obj, entry, heroKey, extraName) => {
    obj.traverse((child) => {
      if (!child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;
      if (entry) {
        child.userData = {
          kind: 'building',
          building: entry.b,
          bIdx: entry.bIdx,
          provenance: 'illustrated_hero',
          heroKey,
        };
      } else {
        child.userData = {
          kind: 'landmark',
          title: extraName || heroKey,
          provenance: 'illustrated_hero',
          heroKey,
        };
      }
      pickables.push(child);
    });
  };

  // =========================================================================
  // 1. HOBOKEN TERMINAL (Headhouse + 225-ft Copper Clock Tower + Bush Shed)
  // =========================================================================
  const termEntry = byId.get('hob-3087');
  if (termEntry) {
    const b = termEntry.b;
    const termGrp = new THREE.Group();
    const gz = b.gz ?? 2.3;
    const baseY = gz - 4.0;
    const eaveY = gz + b.h; // ~60.6 ft NAVD88

    // Main Beaux-Arts Headhouse footprint
    const { wallGeo, roofGeo } = buildFootprintVolumeGeos(b.r, baseY, eaveY - 8.0);
    termGrp.add(new THREE.Mesh(wallGeo, mats.limestone));
    termGrp.add(new THREE.Mesh(roofGeo, mats.copperDark));

    // Copper mansard / hipped crown over headhouse & ferry concourse
    const { wallGeo: mansardWall, roofGeo: mansardRoof } = buildFootprintVolumeGeos(
      b.r, eaveY - 8.0, eaveY + 6.0, 0.90, b.cx, b.cy
    );
    termGrp.add(new THREE.Mesh(mansardWall, mats.copperLight));
    termGrp.add(new THREE.Mesh(mansardRoof, mats.copperDark));

    // Raised Beaux-Arts Waiting Room Clerestory Monitor
    const { wallGeo: clWall, roofGeo: clRoof } = buildFootprintVolumeGeos(
      b.r, eaveY + 6.0, gz + (b.ph || 73.2), 0.56, b.cx, b.cy
    );
    termGrp.add(new THREE.Mesh(clWall, mats.warmGlow));
    termGrp.add(new THREE.Mesh(clRoof, mats.copperLight));

    // Arched Ferry Slip Facade Bays facing Hudson River (+X east face)
    const ferryEdges = [
      { a: [1935.7, -3883.7], b: [1858.8, -4082.8], bays: 2 },
      { a: [1858.8, -4082.8], b: [1756.7, -4306.8], bays: 3 },
    ];
    for (const fe of ferryEdges) {
      const dx = fe.b[0] - fe.a[0];
      const dy = fe.b[1] - fe.a[1];
      const len = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      // Outward normal for CCW ring (or east-pointing normal: ensure nx > 0)
      let nx = dy / len, ny = -dx / len;
      if (nx < 0) { nx = -nx; ny = -ny; }
      for (let s = 0; s < fe.bays; s++) {
        const f = (s + 0.5) / fe.bays;
        const sx = fe.a[0] + dx * f;
        const sy = fe.a[1] + dy * f;

        // Tall arched ferry slip bay window + copper pediment arch
        const bayWin = new THREE.Mesh(new THREE.BoxGeometry(32, 22, 2.5), mats.warmGlow);
        bayWin.position.set(sx + nx * 1.2, gz + 20, -(sy + ny * 1.2));
        bayWin.rotation.y = ang;
        termGrp.add(bayWin);

        const archGeo = new THREE.CylinderGeometry(16, 16, 3.0, 12, 1, false, 0, Math.PI);
        archGeo.rotateZ(Math.PI / 2);
        archGeo.rotateY(Math.PI / 2);
        const archCap = new THREE.Mesh(archGeo, mats.copperLight);
        archCap.rotation.y = ang;
        archCap.position.set(sx + nx * 1.5, gz + 31, -(sy + ny * 1.5));
        termGrp.add(archCap);

        // Projecting verdigris copper ferry slip canopy
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(48, 3.6, 20), mats.copperLight);
        canopy.position.set(sx + nx * 10, gz + 18, -(sy + ny * 10));
        canopy.rotation.y = ang;
        termGrp.add(canopy);
      }
    }

    // Reconstructed 225-ft Copper Clock Tower at (1592.5, -4208.5)
    const tx = 1592.5;
    const ty = -4208.5;
    const tgz = 4.3;
    const towerGrp = new THREE.Group();
    towerGrp.position.set(tx, tgz, -ty);

    // Pedestal & Limestone Shaft (0 -> 132 ft AGL)
    const ped = new THREE.Mesh(new THREE.BoxGeometry(36, 56, 36), mats.limestone);
    ped.position.y = 28;
    towerGrp.add(ped);

    const shaft = new THREE.Mesh(new THREE.BoxGeometry(30, 82, 30), mats.warmStone);
    shaft.position.y = 95;
    towerGrp.add(shaft);

    // Vertical corner pilasters & arched shaft windows
    for (const sx of [-13.5, 13.5]) {
      for (const sz of [-13.5, 13.5]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(5, 86, 5), mats.limestone);
        pil.position.set(sx, 95, sz);
        towerGrp.add(pil);
      }
    }
    for (const ang of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(10, 46, 2), mats.warmGlow);
      slot.position.set(Math.sin(ang) * 15.2, 95, Math.cos(ang) * 15.2);
      slot.rotation.y = ang;
      towerGrp.add(slot);
    }

    // Projecting Beaux-Arts Balcony Cornice (136 -> 144 ft AGL)
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(40, 7, 40), mats.limestone);
    cornice.position.y = 138;
    towerGrp.add(cornice);

    // Copper Clock Housing Stage (142 -> 178 ft AGL) with 4 Illuminated Clock Faces
    const clockBox = new THREE.Mesh(new THREE.BoxGeometry(32, 36, 32), mats.copperDark);
    clockBox.position.y = 160;
    towerGrp.add(clockBox);

    const clockCap = new THREE.Mesh(new THREE.BoxGeometry(35, 4.5, 35), mats.copperLight);
    clockCap.position.y = 179;
    towerGrp.add(clockCap);

    for (const ang of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(10.8, 10.8, 2.2, 20), mats.goldFinial);
      bezel.rotation.x = Math.PI / 2;
      bezel.rotation.z = -ang;
      bezel.position.set(Math.sin(ang) * 16.2, 161, Math.cos(ang) * 16.2);
      towerGrp.add(bezel);

      const face = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 9.5, 2.6, 20), mats.clockFace);
      face.rotation.x = Math.PI / 2;
      face.rotation.z = -ang;
      face.position.set(Math.sin(ang) * 16.4, 161, Math.cos(ang) * 16.4);
      towerGrp.add(face);
    }

    // Lantern Cupola (181 -> 202 ft AGL) + Copper Dome + Spire Finial (225 ft AGL)
    const cupolaBase = new THREE.Mesh(new THREE.CylinderGeometry(12, 13.5, 20, 8), mats.copperLight);
    cupolaBase.position.y = 191;
    towerGrp.add(cupolaBase);

    const lanternGlow = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 9.2, 14, 8), mats.warmGlow);
    lanternGlow.position.y = 191;
    towerGrp.add(lanternGlow);

    const dome = new THREE.Mesh(new THREE.SphereGeometry(12.2, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), mats.copperDark);
    dome.position.y = 201;
    dome.scale.set(1, 1.15, 1);
    towerGrp.add(dome);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(2.6, 14, 8), mats.goldFinial);
    spire.position.y = 219;
    towerGrp.add(spire);

    termGrp.add(towerGrp);

    // Bush-Type Train Shed: x = [850, 1485], y = [-4395, -4060]
    // Aligned to NJT rail corridor (+1.12 deg) so Bay #2 straddles the track with >= 27 ft lateral clearance on both sides!
    const shedGrp = new THREE.Group();
    const shedLenX = 635; // x = [850, 1485]
    const shedCenterX = 1167.5;
    const trackCenterY = -4249.3; // NJT sim_routes.rail at x=1167.5
    const shedBaseZ = 7.0;
    const trackAngle = Math.atan2(-4242.8 - (-4286.3), 1528.3 - (-705.0)); // +1.12 deg
    shedGrp.position.set(shedCenterX, shedBaseZ, -trackCenterY);
    shedGrp.rotation.y = trackAngle;

    const bayCount = 6;
    const bayW = 56; // 6 * 56 = 336 ft total span
    // Local Z offsets from trackCenterY (recall Three.js +Z = -y_data):
    // Bay indices 0..5 center at local Z = [-168, -112, -56, 0, +56, +112]?
    // Put Bay #3 at local z = 0 (directly centered over NJT rail track), bays -3..+2 span y_data [-4389, -4053]!
    const firstRowZ = -196; // local z from -196 (y=-4053) to +140 (y=-4389)
    const colRows = bayCount + 1;
    const colXSteps = 10;
    const distToSeg2D = (px, py, ax, ay, bx, by) => {
      const vx = bx - ax, vy = by - ay;
      const l2 = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l2));
      return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
    };
    const cosT = Math.cos(trackAngle), sinT = Math.sin(trackAngle);
    for (let r = 0; r < colRows; r++) {
      const zPos = firstRowZ + r * bayW;
      // Clear-span center track zone (r=2,3,4) omits interior columns and suspends from transverse steel portal trusses
      const isOuterSupport = (r === 0 || r === 1 || r === colRows - 2 || r === colRows - 1);
      for (let c = 0; c < colXSteps; c++) {
        const xPos = -shedLenX * 0.5 + 12 + (c / (colXSteps - 1)) * (shedLenX - 24);
        // Transform local (xPos, zPos) into data (x, y) to guard against all rail paths
        const wx = shedCenterX + xPos * cosT + zPos * sinT;
        const wy = trackCenterY + xPos * sinT - zPos * cosT;
        const dSeg1 = distToSeg2D(wx, wy, 1528.3, -4242.8, -705.0, -4286.3);
        const dSeg2 = distToSeg2D(wx, wy, 1528.3, -4242.8, -4100.0, -3422.9);
        if (!isOuterSupport || dSeg1 < 16 || dSeg2 < 16) continue;
        const col = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, 27, 6), mats.darkIron);
        col.position.set(xPos, 13.5, zPos);
        shedGrp.add(col);
      }
      // Longitudinal eaves girder beam
      const girder = new THREE.Mesh(new THREE.BoxGeometry(shedLenX, 2.6, 2.2), mats.darkIron);
      girder.position.set(0, 27.0, zPos);
      shedGrp.add(girder);
    }

    // Transverse overhead steel portal beams supporting clear-span bays at eave height (27 ft)
    for (let c = 0; c < colXSteps; c++) {
      const rx = -shedLenX * 0.5 + 12 + (c / (colXSteps - 1)) * (shedLenX - 24);
      const portalBeam = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.2, bayCount * bayW), mats.darkIron);
      portalBeam.position.set(rx, 27.0, firstRowZ + (bayCount * bayW) * 0.5);
      shedGrp.add(portalBeam);
    }

    // 6 Longitudinal Vaulted Barrel Bays with Skylight Monitors & Steel Truss Ribs
    for (let bIdxBay = 0; bIdxBay < bayCount; bIdxBay++) {
      const bayCenterZ = firstRowZ + (bIdxBay + 0.5) * bayW;
      const archR = bayW * 0.49;

      // Translucent vaulted skylight canopy shell (axis along X, arch curving up +Y)
      const vaultGeo = new THREE.CylinderGeometry(archR, archR, shedLenX, 14, 1, true, 0, Math.PI);
      vaultGeo.rotateZ(Math.PI / 2);
      const vaultMesh = new THREE.Mesh(vaultGeo, mats.skylightGlass);
      vaultMesh.scale.set(1, 0.52, 1); // Low-profile Bush shed arch (~14 ft rise above 27 ft springline -> 41 ft)
      vaultMesh.position.set(0, 27.0, bayCenterZ);
      shedGrp.add(vaultMesh);

      // Raised Bush monitor ridge strip along center of each barrel
      const monCap = new THREE.Mesh(new THREE.BoxGeometry(shedLenX - 8, 3.2, 10), mats.copperDark);
      monCap.position.set(0, 42.2, bayCenterZ);
      shedGrp.add(monCap);

      // Steel arched truss ribs spaced along the shed
      for (let t = 0; t < colXSteps; t++) {
        const rx = -shedLenX * 0.5 + 12 + (t / (colXSteps - 1)) * (shedLenX - 24);
        const ribGeo = new THREE.TorusGeometry(archR, 1.15, 5, 14, Math.PI);
        ribGeo.rotateY(Math.PI / 2);
        const rib = new THREE.Mesh(ribGeo, mats.darkIron);
        rib.scale.set(1, 0.52, 1);
        rib.position.set(rx, 27.0, bayCenterZ);
        shedGrp.add(rib);
      }
    }

    termGrp.add(shedGrp);
    tagPickable(termGrp, termEntry, 'terminal');
    group.add(termGrp);
  }

  // =========================================================================
  // 2. 1883 HOBOKEN CITY HALL (hob-168, H-plan Second Empire + Clock Cupola)
  // =========================================================================
  const cityHallEntry = byId.get('hob-168');
  if (cityHallEntry) {
    const b = cityHallEntry.b;
    const chGrp = new THREE.Group();
    const gz = b.gz ?? 17.5;
    const eaveY = gz + (b.h || 80.3) - 18.0; // Brick parapet / mansard eave ~62 ft AGL
    const mansardTopY = gz + (b.h || 80.3);    // Slate mansard top ~80 ft AGL
    const axis = -11.4 * (Math.PI / 180);      // Hoboken street-grid orientation

    // Rusticated stone base story (gz - 4 to gz + 16)
    const { wallGeo: rustWall } = buildFootprintVolumeGeos(b.r, gz - 4.0, gz + 16.0);
    chGrp.add(new THREE.Mesh(rustWall, mats.warmStone));

    // Red brick H-plan main stories (gz + 16 to eaveY)
    const { wallGeo: brickWall, roofGeo: brickCap } = buildFootprintVolumeGeos(b.r, gz + 16.0, eaveY);
    chGrp.add(new THREE.Mesh(brickWall, mats.redBrick));
    chGrp.add(new THREE.Mesh(brickCap, mats.slabCream));

    // Projecting classical cornice belt
    const { wallGeo: cornWall } = buildFootprintVolumeGeos(b.r, eaveY - 2.5, eaveY + 1.0, 1.03, b.cx, b.cy);
    chGrp.add(new THREE.Mesh(cornWall, mats.slabCream));

    // Steep Second Empire slate mansard roof over H-plan
    const { wallGeo: manWall, roofGeo: manRoof } = buildFootprintVolumeGeos(b.r, eaveY + 1.0, mansardTopY, 0.86, b.cx, b.cy);
    chGrp.add(new THREE.Mesh(manWall, mats.slate));
    chGrp.add(new THREE.Mesh(manRoof, mats.slate));

    // Arched window bays & Mansard Dormer Gables placed directly along exterior brick faces
    const addCityHallFacadeBays = (ax, ay, bx, by, count) => {
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      // Outward normal for clockwise footprint edge in (x, y) is (-dy/len, dx/len); compute from centroid!
      let nx = -dy / len, ny = dx / len;
      const mx0 = (ax + bx) * 0.5, my0 = (ay + by) * 0.5;
      if ((mx0 - b.cx) * nx + (my0 - b.cy) * ny < 0) { nx = -nx; ny = -ny; }

      for (let k = 0; k < count; k++) {
        const f = (k + 0.5) / count;
        const wx = ax + dx * f;
        const wy = ay + dy * f;
        for (let st = 0; st < 2; st++) {
          const win = new THREE.Mesh(new THREE.BoxGeometry(7.2, 9.5, 1.8), mats.warmGlow);
          win.position.set(wx + nx * 0.9, gz + 24 + st * 17, -(wy + ny * 0.9));
          win.rotation.y = ang;
          chGrp.add(win);
        }
        // Dormer gable seated on mansard slope
        const dorm = new THREE.Mesh(new THREE.BoxGeometry(8.5, 9, 8.5), mats.slabCream);
        dorm.position.set(wx - nx * 2.5, eaveY + 6.5, -(wy - ny * 2.5));
        dorm.rotation.y = ang;
        chGrp.add(dorm);
        const dormCap = new THREE.Mesh(new THREE.ConeGeometry(5.5, 5.2, 4), mats.slate);
        dormCap.position.set(wx - nx * 2.5, eaveY + 13.5, -(wy - ny * 2.5));
        dormCap.rotation.y = ang + Math.PI / 4;
        chGrp.add(dormCap);
      }
    };

    // North 1st St wing, South Newark St wing, West Washington St wings & central portico
    addCityHallFacadeBays(425.8, -3312.0, 541.2, -3335.3, 5);
    addCityHallFacadeBays(517.0, -3443.8, 402.2, -3418.2, 5);
    addCityHallFacadeBays(402.2, -3418.2, 409.5, -3387.0, 2);
    addCityHallFacadeBays(419.1, -3347.2, 425.8, -3312.0, 2);

    // Central Tiered Clock Cupola & Lantern centered cleanly inside H-plan mansard crown (~95 ft AGL)
    const cupX = b.cx;
    const cupY = b.cy;
    const centerPav = new THREE.Mesh(new THREE.BoxGeometry(30, 12, 28), mats.slate);
    centerPav.position.set(cupX, mansardTopY + 1, -cupY);
    centerPav.rotation.y = axis;
    chGrp.add(centerPav);

    const cupGrp = new THREE.Group();
    cupGrp.position.set(cupX, mansardTopY - 4, -cupY);
    cupGrp.rotation.y = axis;

    const cupPed = new THREE.Mesh(new THREE.BoxGeometry(22, 10, 22), mats.slabCream);
    cupPed.position.y = 5;
    cupGrp.add(cupPed);

    const cupDrum = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.5, 11, 8), mats.warmGlow);
    cupDrum.position.y = 14.5;
    cupGrp.add(cupDrum);

    const cupDome = new THREE.Mesh(new THREE.SphereGeometry(9.0, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), mats.copperLight);
    cupDome.position.y = 20;
    cupDome.scale.set(1, 1.15, 1);
    cupGrp.add(cupDome);

    const cupFinial = new THREE.Mesh(new THREE.ConeGeometry(1.5, 7, 6), mats.goldFinial);
    cupFinial.position.y = 32; // ~95+ ft AGL total!
    cupGrp.add(cupFinial);

    chGrp.add(cupGrp);
    tagPickable(chGrp, cityHallEntry, 'city_hall');
    group.add(chGrp);
  }

  // =========================================================================
  // 3. EDWIN A. STEVENS HALL (hob-1746, Neo-Gothic Campus Hall + 112-ft Spire)
  // =========================================================================
  const stevensEntry = byId.get('hob-1746');
  if (stevensEntry) {
    const b = stevensEntry.b;
    const stGrp = new THREE.Group();
    const gz = b.gz ?? 38.4;
    const wallH = (b.h || 63.7) - 18.0; // Eave at ~45.7 ft AGL
    const eaveY = gz + wallH;
    const ridgeY = gz + (b.ph || 83.9) - 12.0;
    const axis = -12.7 * (Math.PI / 180);

    // Warm buff / brownstone masonry main footprint + DeBaun rear wing
    const { wallGeo: stWall, roofGeo: stFlat } = buildFootprintVolumeGeos(b.r, gz - 4.0, eaveY);
    stGrp.add(new THREE.Mesh(stWall, mats.brownstone));
    stGrp.add(new THREE.Mesh(stFlat, mats.slate));

    // Horizontal stone belt course
    const { wallGeo: belt } = buildFootprintVolumeGeos(b.r, gz + 20, gz + 22.5, 1.015, b.cx, b.cy);
    stGrp.add(new THREE.Mesh(belt, mats.limestone));

    // Steep pitched slate gable roofs over main 5th St wing and DeBaun rear wing
    const makePitchedGable = (cx2, cy2, len, span, rotY, baseH, peakH) => {
      const shape = new THREE.Shape();
      shape.moveTo(-span * 0.5, 0);
      shape.lineTo(span * 0.5, 0);
      shape.lineTo(0, peakH);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
      geo.translate(0, 0, -len * 0.5);
      geo.rotateY(rotY + Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mats.slate);
      mesh.position.set(cx2, baseH, -cy2);
      return mesh;
    };

    // Main Hudson/5th St wing roof (oriented along -12.7° E-W)
    stGrp.add(makePitchedGable(1476, -1522, 168, 56, axis, eaveY - 1, 24));
    // DeBaun Auditorium North rear wing roof (oriented along +77.3° N-S)
    stGrp.add(makePitchedGable(1494, -1454, 96, 50, axis + Math.PI / 2, eaveY - 1, 22));

    // Pointed Gothic lancet window arcades along the 5th St south facade (edge 0)
    const sA = [1558.8, -1574.7], sB = [1382.1, -1534.8];
    const sDx = sB[0] - sA[0], sDy = sB[1] - sA[1];
    const sLen = Math.hypot(sDx, sDy);
    const sAng = Math.atan2(sDy, sDx);
    let sNx = -sDy / sLen, sNy = sDx / sLen;
    if ((1470 - b.cx) * sNx + (-1554 - b.cy) * sNy < 0) { sNx = -sNx; sNy = -sNy; }
    for (let k = 0; k < 7; k++) {
      if (k === 3) continue; // Center is projecting entrance tower
      const f = (k + 0.5) / 7;
      const wx = sA[0] + sDx * f + sNx * 1.1;
      const wy = sA[1] + sDy * f + sNy * 1.1;
      const lancet = new THREE.Mesh(new THREE.BoxGeometry(7.2, 21, 2.0), mats.warmGlow);
      lancet.position.set(wx, gz + 23, -wy);
      lancet.rotation.y = sAng;
      stGrp.add(lancet);
    }

    // Central Projecting Neo-Gothic Entrance Tower at (1469.5, -1544.5) peaking ~112 ft AGL
    const twGrp = new THREE.Group();
    twGrp.position.set(1469.5, gz, 1544.5);
    twGrp.rotation.y = axis;

    const twBase = new THREE.Mesh(new THREE.BoxGeometry(28, 80, 28), mats.brownstone);
    twBase.position.y = 36; // Spans [-4, +76] relative to gz for zero slope gap
    twGrp.add(twBase);

    // Corner buttresses & 4 stone corner pinnacles
    for (const bx of [-13, 13]) {
      for (const bz of [-13, 13]) {
        const butt = new THREE.Mesh(new THREE.BoxGeometry(5.5, 82, 5.5), mats.warmStone);
        butt.position.set(bx, 37, bz);
        twGrp.add(butt);

        const pin = new THREE.Mesh(new THREE.ConeGeometry(2.8, 12, 4), mats.limestone);
        pin.position.set(bx, 84, bz);
        pin.rotation.y = Math.PI / 4;
        twGrp.add(pin);
      }
    }

    // Tall Gothic belfry lancets
    for (const ang of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const belfry = new THREE.Mesh(new THREE.BoxGeometry(9, 18, 2), mats.warmGlow);
      belfry.position.set(Math.sin(ang) * 14.2, 62, Math.cos(ang) * 14.2);
      belfry.rotation.y = ang;
      twGrp.add(belfry);
    }

    // Pointed Octagonal Slate Spire + Finial (~112 ft AGL total)
    const spire = new THREE.Mesh(new THREE.ConeGeometry(11.5, 34, 8), mats.slate);
    spire.position.y = 95;
    twGrp.add(spire);

    const stFinial = new THREE.Mesh(new THREE.ConeGeometry(1.4, 6, 6), mats.goldFinial);
    stFinial.position.y = 113;
    twGrp.add(stFinial);

    stGrp.add(twGrp);
    tagPickable(stGrp, stevensEntry, 'stevens_hall');
    group.add(stGrp);
  }

  // =========================================================================
  // 4. PIER A PAVILIONS (East Rotunda Gazebo + 4 Promenade Pavilions + Apron)
  // =========================================================================
  const pierAGrp = new THREE.Group();
  const pierAxis = -11.5 * (Math.PI / 180);

  // Subtle pier timber edge apron & cast-iron bollards around Pier A Park
  const pierCorners = [
    [1591.7, -3292.2],
    [2256.8, -3427.4],
    [2193.5, -3718.7],
    [1530.2, -3558.8],
  ];
  for (let i = 0; i < pierCorners.length; i++) {
    const a = pierCorners[i];
    const b2 = pierCorners[(i + 1) % pierCorners.length];
    const dx = b2[0] - a[0], dy = b2[1] - a[1];
    const len = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    const apron = new THREE.Mesh(new THREE.BoxGeometry(len, 2.2, 4.5), mats.timber);
    apron.position.set((a[0] + b2[0]) * 0.5, 11.4, -((a[1] + b2[1]) * 0.5));
    apron.rotation.y = ang;
    pierAGrp.add(apron);

    const numBollards = Math.max(2, Math.floor(len / 90));
    for (let k = 1; k < numBollards; k++) {
      const f = k / numBollards;
      const bol = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 3.6, 8), mats.darkIron);
      bol.position.set(a[0] + dx * f, 13.8, -(a[1] + dy * f));
      pierAGrp.add(bol);
    }
  }

  // East Waterfront Open-Air Colonnade Gazebo (2236.1, -3463.2)
  const gazGrp = new THREE.Group();
  const gx = pierAEastEntry?.b?.cx ?? PIER_A_EAST_CENTROID.x;
  const gy = pierAEastEntry?.b?.cy ?? PIER_A_EAST_CENTROID.y;
  const gBase = 9.0;
  gazGrp.position.set(gx, gBase, -gy);

  // Granite plinth seated cleanly to Pier A deck (gz=12.2)
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(26, 27.5, 5.2, 12), mats.granite);
  plinth.position.y = 2.6;
  gazGrp.add(plinth);

  // Ringed balustrade + 12 open-air colonnade columns
  const railRing = new THREE.Mesh(new THREE.TorusGeometry(23.5, 0.9, 6, 24), mats.whiteCol);
  railRing.rotation.x = Math.PI / 2;
  railRing.position.y = 8.4;
  gazGrp.add(railRing);

  const colCount = 12;
  for (let i = 0; i < colCount; i++) {
    const a = (i / colCount) * Math.PI * 2;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, 13.5, 8), mats.whiteCol);
    col.position.set(Math.cos(a) * 23.2, 11.9, Math.sin(a) * 23.2);
    gazGrp.add(col);
  }

  // Cornice ring + tiered copper hip roof + lantern cupola (~33.5 ft total)
  const eaveRing = new THREE.Mesh(new THREE.CylinderGeometry(26.2, 24.5, 2.2, 12), mats.whiteCol);
  eaveRing.position.y = 19.2;
  gazGrp.add(eaveRing);

  const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(27.5, 9.5, 12), mats.copperLight);
  lowerRoof.position.y = 24.8;
  gazGrp.add(lowerRoof);

  const gazLantern = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 6.2, 4.8, 8), mats.warmGlow);
  gazLantern.position.y = 29.8;
  gazGrp.add(gazLantern);

  const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(7.2, 5.5, 8), mats.copperDark);
  upperRoof.position.y = 34.4;
  gazGrp.add(upperRoof);

  const gazFinial = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 8), mats.goldFinial);
  gazFinial.position.y = 37.5;
  gazGrp.add(gazFinial);

  tagPickable(gazGrp, pierAEastEntry, 'pier_a', 'Pier A East Gazebo');
  pierAGrp.add(gazGrp);

  // 4 Pier A Promenade Open-Air Pavilions aligned to -11.5° Pier Axis
  const promPavs = [
    { x: 1754.2, y: -3464.9, w: 23, d: 17, name: 'Pier A West Pavilion' },
    { x: 1908.0, y: -3451.3, w: 15, d: 16, name: 'Pier A Mid-West Pavilion' },
    { x: 2061.2, y: -3436.8, w: 16, d: 16, name: 'Pier A Mid-East Pavilion' },
    { x: 1834.0, y: -3369.4, w: 15, d: 15, name: 'Pier A North-Edge Pavilion' },
  ];
  for (const pv of promPavs) {
    const pGrp = new THREE.Group();
    pGrp.position.set(pv.x, 12.2, -pv.y);
    pGrp.rotation.y = pierAxis;

    const pad = new THREE.Mesh(new THREE.BoxGeometry(pv.w + 2, 1.0, pv.d + 2), mats.granite);
    pad.position.y = 0.5;
    pGrp.add(pad);

    for (const cx2 of [-pv.w * 0.42, pv.w * 0.42]) {
      for (const cz2 of [-pv.d * 0.42, pv.d * 0.42]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.75, 10.5, 6), mats.whiteCol);
        post.position.set(cx2, 6.2, cz2);
        pGrp.add(post);
      }
    }
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(pv.w + 2.4, 1.4, pv.d + 2.4), mats.whiteCol);
    fascia.position.y = 11.8;
    pGrp.add(fascia);

    const hip = new THREE.Mesh(new THREE.ConeGeometry(Math.max(pv.w, pv.d) * 0.78, 5.5, 4), mats.copperLight);
    hip.position.y = 15.2;
    hip.rotation.y = Math.PI / 4;
    pGrp.add(hip);

    const lantern = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 8), mats.warmGlow);
    lantern.position.y = 10.2;
    pGrp.add(lantern);

    tagPickable(pGrp, pierAEastEntry, 'pier_a', pv.name);
    pierAGrp.add(pGrp);
  }

  group.add(pierAGrp);

  // =========================================================================
  // 5. MAXWELL PLACE (hob-3155..3162 + Maxwell Park Bulkhead Promenade Pergola)
  // =========================================================================
  const maxwellIds = ['hob-3155', 'hob-3156', 'hob-3157', 'hob-3159', 'hob-3160', 'hob-3161', 'hob-3162'];
  const maxAxis = -12.8 * (Math.PI / 180);

  for (const mid of maxwellIds) {
    const entry = byId.get(mid);
    if (!entry) continue;
    const b = entry.b;
    const mGrp = new THREE.Group();
    const gz = b.gz ?? 15.2;
    const baseY = Math.min(gz - 6.0, 2.0); // Grounded well below lower bluff terrain (min ~8.8 ft NAVD88)
    const roofY = gz + b.h;
    const peakY = gz + Math.max(b.h + 10.0, b.ph || b.h + 10.0);

    // Primary terracotta-brick massing + granite foundation skirt
    const { wallGeo, roofGeo, pts } = buildFootprintVolumeGeos(b.r, baseY, roofY);
    mGrp.add(new THREE.Mesh(wallGeo, mats.terracotta));
    mGrp.add(new THREE.Mesh(roofGeo, mats.granite));

    const { wallGeo: plinthWall } = buildFootprintVolumeGeos(b.r, baseY, Math.max(baseY + 4.0, gz + 2.0), 1.004, b.cx, b.cy);
    mGrp.add(new THREE.Mesh(plinthWall, mats.granite));

    // Horizontal cream concrete floor slab bands & glass window strips every ~18 ft
    for (let hOff = 18; hOff < b.h - 8; hOff += 18) {
      const { wallGeo: slabWall } = buildFootprintVolumeGeos(b.r, gz + hOff, gz + hOff + 2.2, 1.012, b.cx, b.cy);
      mGrp.add(new THREE.Mesh(slabWall, mats.slabCream));
      const { wallGeo: winBand } = buildFootprintVolumeGeos(b.r, gz + hOff + 4.5, gz + hOff + 13.5, 1.005, b.cx, b.cy);
      mGrp.add(new THREE.Mesh(winBand, mats.modernGlass));
    }

    // Stacked Riverfront Balcony Decks & Chamfered Bay Projections on East (+X) facing walls
    for (let i = 0; i < pts.length; i++) {
      const p0 = pts[i];
      const p1 = pts[(i + 1) % pts.length];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy);
      if (len < 22) continue;
      // Outward normal for CCW ring in data (x, y) is (dy/len, -dx/len)
      const nx = dy / len;
      const ny = -dx / len;
      // East riverfront edges have nx > 0.6
      if (nx > 0.55) {
        const emx = (p0.x + p1.x) * 0.5;
        const emy = (p0.y + p1.y) * 0.5;
        const edgeAng = Math.atan2(dy, dx);
        const stackCount = Math.min(3, Math.max(1, Math.floor(len / 34)));
        for (let s = 0; s < stackCount; s++) {
          const frac = stackCount === 1 ? 0 : (s - (stackCount - 1) * 0.5) * 28;
          const bx = emx + (dx / len) * frac + nx * 3.5;
          const by = emy + (dy / len) * frac + ny * 3.5;

          // Chamfered glass bay column
          const bay = new THREE.Mesh(new THREE.BoxGeometry(16, b.h - 24, 6.5), mats.modernGlass);
          bay.position.set(bx, gz + (b.h + 12) * 0.5, -by);
          bay.rotation.y = edgeAng;
          mGrp.add(bay);

          // Stacked balcony floor plates
          for (let bh = 24; bh < b.h - 14; bh += 22) {
            const deck = new THREE.Mesh(new THREE.BoxGeometry(20, 1.5, 9.5), mats.slabCream);
            deck.position.set(bx + nx * 1.5, gz + bh, -(by + ny * 1.5));
            deck.rotation.y = edgeAng;
            mGrp.add(deck);
          }
        }
      }
    }

    // Stepped Setback Penthouse Pavilion + Slatted Rooftop Pergola sized inside penthouse polygon
    const { wallGeo: phWall, roofGeo: phRoof, pts: phPts } = buildFootprintVolumeGeos(b.r, roofY, peakY, 0.55, b.cx, b.cy);
    mGrp.add(new THREE.Mesh(phWall, mats.modernGlass));
    mGrp.add(new THREE.Mesh(phRoof, mats.slate));

    // Fit pergola strictly inside the 0.55-inset penthouse roof polygon in grid (u, v) coordinates
    const cosA = Math.cos(maxAxis), sinA = Math.sin(maxAxis);
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (const p of phPts) {
      const dx = p.x - b.cx, dy = p.y - b.cy;
      const u = dx * cosA + dy * sinA;
      const v = -dx * sinA + dy * cosA;
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }
    const toWorld = (u, v) => ({
      x: b.cx + u * cosA - v * sinA,
      y: b.cy + u * sinA + v * cosA,
    });
    let bestPergola = null;
    for (const cuFrac of [0.5, 0.35, 0.65, 0.25, 0.75]) {
      for (const cvFrac of [0.5, 0.35, 0.65, 0.25, 0.75]) {
        const cu = uMin + (uMax - uMin) * cuFrac;
        const cv = vMin + (vMax - vMin) * cvFrac;
        const cW = toWorld(cu, cv);
        if (!pointInPoly2D(cW.x, cW.y, phPts)) continue;
        for (const uf of [0.65, 0.50, 0.38, 0.26]) {
          for (const vf of [0.65, 0.50, 0.38, 0.26]) {
            const hu = (uMax - uMin) * 0.5 * uf;
            const hv = (vMax - vMin) * 0.5 * vf;
            if (hu < 5 || hv < 5) continue;
            const pU0 = cu - hu, pU1 = cu + hu;
            const pV0 = cv - hv, pV1 = cv + hv;
            const checks = [
              cW,
              toWorld(pU0, pV0), toWorld(pU1, pV0), toWorld(pU1, pV1), toWorld(pU0, pV1),
              toWorld(cu, pV0), toWorld(cu, pV1), toWorld(pU0, cv), toWorld(pU1, cv),
            ];
            if (checks.every((pt) => pointInPoly2D(pt.x, pt.y, phPts))) {
              const area = (pU1 - pU0) * (pV1 - pV0);
              if (!bestPergola || area > bestPergola.area) {
                bestPergola = { area, pU0, pU1, pV0, pV1, cu, cv };
              }
            }
          }
        }
      }
    }

    if (bestPergola) {
      const { pU0, pU1, pV0, pV1, cu, cv } = bestPergola;
      const pW = pU1 - pU0;
      const pD = pV1 - pV0;
      const pCenter = toWorld(cu, cv);

      // 4 Corner posts (+ mid posts along long side only if strictly inside phPts) seated on penthouse roof
      const uPosts = pW > 46 ? [pU0, cu, pU1] : [pU0, pU1];
      const vPosts = pD > 46 ? [pV0, cv, pV1] : [pV0, pV1];
      for (const pu of uPosts) {
        for (const pv of vPosts) {
          if (pu !== pU0 && pu !== pU1 && pv !== pV0 && pv !== pV1) continue;
          const wp = toWorld(pu, pv);
          if (!pointInPoly2D(wp.x, wp.y, phPts)) continue;
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 7.5, 6), mats.darkIron);
          post.position.set(wp.x, peakY + 3.7, -wp.y);
          mGrp.add(post);
        }
      }
      // Open slatted pergola trellis frame
      const pergFrame = new THREE.Group();
      pergFrame.position.set(pCenter.x, peakY + 7.5, -pCenter.y);
      pergFrame.rotation.y = maxAxis;
      for (const zEdge of [-pD * 0.5, pD * 0.5]) {
        const sideBeam = new THREE.Mesh(new THREE.BoxGeometry(pW + 1.5, 1.4, 1.4), mats.darkIron);
        sideBeam.position.set(0, 0, zEdge);
        pergFrame.add(sideBeam);
      }
      const slatCount = Math.max(4, Math.round(pW / 8));
      for (let s = 0; s <= slatCount; s++) {
        const sx = -pW * 0.5 + (s / slatCount) * pW;
        const slat = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, pD + 1.5), mats.darkIron);
        slat.position.set(sx, 0.4, 0);
        pergFrame.add(slat);
      }
      mGrp.add(pergFrame);
    }

    tagPickable(mGrp, entry, 'maxwell_place');
    group.add(mGrp);
  }

  // Maxwell Park Bulkhead Waterfront Promenade Pergola Accent (2595, 928) -> (2875, 856) at gz = 10.0
  const mpGrp = new THREE.Group();
  const mpStart = { x: 2595, y: 928 };
  const mpEnd = { x: 2875, y: 856 };
  const mpDx = mpEnd.x - mpStart.x;
  const mpDy = mpEnd.y - mpStart.y;
  const mpLen = Math.hypot(mpDx, mpDy);
  const mpAng = Math.atan2(mpDy, mpDx);
  const mpCx = (mpStart.x + mpEnd.x) * 0.5;
  const mpCy = (mpStart.y + mpEnd.y) * 0.5;

  // Longitudinal timber edge beams + open slatted cross-rafters (no solid plank canopy)
  const mpTopGrp = new THREE.Group();
  mpTopGrp.position.set(mpCx, 22.5, -mpCy);
  mpTopGrp.rotation.y = mpAng;
  for (const lat of [-6.5, 6.5]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(mpLen + 4, 1.5, 1.4), mats.timber);
    beam.position.set(0, 0, -lat);
    mpTopGrp.add(beam);
  }
  const rafterCount = Math.floor(mpLen / 10);
  for (let k = 0; k <= rafterCount; k++) {
    const rx = -mpLen * 0.5 + (k / rafterCount) * mpLen;
    const rafter = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.2, 16.5), mats.timber);
    rafter.position.set(rx, 0.5, 0);
    mpTopGrp.add(rafter);
  }
  mpGrp.add(mpTopGrp);

  for (let k = 0; k <= 6; k++) {
    const f = k / 6;
    const bx = mpStart.x + mpDx * f;
    const by = mpStart.y + mpDy * f;
    for (const lat of [-6.5, 6.5]) {
      const lx = bx + (-mpDy / mpLen) * lat;
      const ly = by + (mpDx / mpLen) * lat;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.8, 12.5, 6), mats.darkIron);
      post.position.set(lx, 16.2, -ly);
      mpGrp.add(post);
    }
  }
  tagPickable(mpGrp, byId.get('hob-3162'), 'maxwell_place', 'Maxwell Park Bulkhead Pergola');
  group.add(mpGrp);

  // =========================================================================
  // STATE CONTROLLERS (Dusk / X-Ray / Shadows / Style)
  // =========================================================================
  const setDusk = (isDusk) => {
    for (const item of trackedMats) {
      if (item.role === 'window') {
        item.mat.color.set(isDusk ? '#fde68a' : item.baseColor);
        item.mat.emissive.set(isDusk ? '#f59e0b' : item.baseEmissive);
        item.mat.emissiveIntensity = isDusk ? 0.78 : item.baseEmissiveInt;
      } else if (item.role === 'clock') {
        item.mat.emissiveIntensity = isDusk ? 0.92 : 0.35;
      } else if (item.role === 'skylight') {
        item.mat.emissive.set(isDusk ? '#f59e0b' : '#1e3a5f');
        item.mat.emissiveIntensity = isDusk ? 0.45 : 0.16;
      }
    }
  };

  const setXRay = (enabled) => {
    for (const item of trackedMats) {
      item.mat.transparent = enabled ? true : item.baseTransparent;
      item.mat.opacity = enabled ? Math.min(0.32, item.baseOpacity) : item.baseOpacity;
      item.mat.depthWrite = enabled ? false : item.baseDepthWrite;
      item.mat.needsUpdate = true;
    }
  };

  const setShadows = (enabled) => {
    group.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = enabled;
        obj.receiveShadow = enabled;
      }
    });
  };

  const setStyle = (mode) => {
    // Preserve bespoke architectural palette in aerial / cad; clean tint in analytical modes
    for (const item of trackedMats) {
      if (mode === 'aerial' || mode === 'cad') {
        item.mat.color.copy(item.baseColor);
      } else if (mode === 'use') {
        if (item.role === 'wall') item.mat.color.copy(item.baseColor).lerp(new THREE.Color('#38bdf8'), 0.35);
        else if (item.role === 'roof') item.mat.color.copy(item.baseColor).lerp(new THREE.Color('#0284c7'), 0.30);
      } else if (mode === 'year') {
        if (item.role === 'wall' || item.role === 'roof') {
          item.mat.color.copy(item.baseColor).lerp(new THREE.Color('#f59e0b'), 0.25);
        }
      } else if (mode === 'audit') {
        if (item.role === 'wall' || item.role === 'roof') {
          item.mat.color.copy(item.baseColor).lerp(new THREE.Color('#22c55e'), 0.28);
        }
      }
    }
  };

  if (dusk) setDusk(true);

  return {
    group,
    pickables,
    setDusk,
    setXRay,
    setShadows,
    setStyle,
  };
}
