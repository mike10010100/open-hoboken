import * as THREE from 'three';
import { AWNING_COLORS, buildFacadeLibrary, createStorefrontSignTexture, pickFacadeKey } from './facades.js';
import { TransitSimulator } from './transitSim.js';
import { computeHobokenSky, createSkyRig } from './skyClock.js';
import { buildHeroLandmarks, isHeroLandmark } from './heroLandmarks.js';

/**
 * Open Hoboken Phase 2: Walkable Street-Level 3D Viewer (`HobokenWalk3D`)
 *
 * Features:
 * - Eye-level (5.6 ft) or Drone/Balcony (26 ft) walking across ALL 1.25 sq mi of Hoboken
 * - Rolling high-detail ~850 ft neighborhood streaming (brick/brownstone/glass facades,
 *   3D cornices, brownstone stoops, commercial storefront glass + awnings + real OSM shop signs!)
 * - Synthesized true-width asphalt roads (`Crb2CrbWdt`), raised concrete curbs/sidewalks (`ROWwidth`),
 *   crosswalks, green bike lanes, detailed street trees, and glowing streetlights
 * - Distant citywide massing backdrop so Castle Point, Waterfront towers & Palisades frame every street view
 * - Street-Level Sewer Cutaway: turns the pavement beneath your feet translucent to expose the actual
 *   NHSA brick/iron sewer mains, vertical catch-basin shafts, pump stations & animated stormwater flow!
 * - Eye-Level Storm-Surge simulator (feel +9.5 ft Sandy surge at actual human height!)
 * - Mobile-native controls: 1-finger look around + left-thumb virtual joystick + tap-to-inspect
 */

export const WALK_STARTS = [
  { id: 'washington', title: 'Washington & 2nd St', x: 716.8, y: -2838.7, yaw: 0.28, desc: 'Historic brick storefronts, OSM shop signs & bus spine (26 ft elev)' },
  { id: 'cityhall', title: 'City Hall & 1st St', x: 612.2, y: -3307.9, yaw: 0.25, desc: '1883 City Hall & Victorian downtown corner (21.5 ft elev)' },
  { id: 'terminal', title: 'Hoboken Terminal Plaza', x: 1083.3, y: -3880.7, yaw: 1.15, desc: '1907 Lackawanna Terminal, PATH tubes, HBLR & Ferry (9.9 ft elev)' },
  { id: 'pier_a', title: 'Sinatra Dr & Pier A', x: 1571.6, y: -3032.5, yaw: 0.22, desc: 'Waterfront promenade & parks overlooking the Hudson (12.3 ft elev)' },
  { id: 'church_sq', title: 'Church Square Park', x: 180.7, y: -1743.1, yaw: 0.45, desc: 'Canopy trees, library & classic brownstone stoops (6.0 ft elev)' },
  { id: 'castlepoint', title: 'Castle Point Bluff', x: 2441.2, y: -419.3, yaw: -2.15, desc: 'Stevens Institute bluff (~94 ft NAVD88 overlook)' },
  { id: 'flood_bowl', title: '1st & Monroe (Flood Bowl)', x: -1683.2, y: -2782.0, yaw: 0.28, desc: 'Western flood bowl (4.1 ft elev) — try Sewer Cutaway & Sandy!' },
  { id: 'nw_park', title: 'NW Resiliency Park', x: -835.5, y: 2156.5, yaw: 0.30, desc: '5-acre stormwater park & uptown developments (5.6 ft elev)' },
];

function signedArea2D(ring) {
  let a = 0;
  const n = ring.length >> 1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1];
  }
  return a * 0.5;
}

export class HobokenWalk3D {
  constructor(container, data, callbacks) {
    this.container = container;
    this.data = data;
    this.callbacks = callbacks;
    this.initialized = false;
    this.active = false;
    this.duskMode = false;
    this.skyDate = '2026-06-21';
    this.skyHour = 14.5;
    this.sewerCutaway = false;
    this.surgeFt = 0;
    this.eyeHeight = 5.8; // Human eye level (ft); toggles to 28 ft elevated balcony/drone view

    // Walker position in data local feet (x East, y North) & look orientation (yaw 0 = looking North -Z)
    this.posX = WALK_STARTS[0].x;
    this.posY = WALK_STARTS[0].y;
    this.yaw = WALK_STARTS[0].yaw;
    this.pitch = 0.04;

    this.keys = new Set();
    this.joyVec = { x: 0, y: 0 };
    this.lastStreamCenter = { x: 1e9, y: 1e9 };
    this.detailRadius = 780;
    this.pickables = [];
    this.rafId = null;
    this.lastTime = 0;
  }

  init() {
    if (this.initialized) {
      this.resize();
      return;
    }
    this.initialized = true;

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#b8daf8');
    this.scene.fog = new THREE.FogExp2('#c8dff5', 0.00024);

    this.camera = new THREE.PerspectiveCamera(64, w / h, 1.2, 9500);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    const isCoarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCoarse ? 1.5 : 2));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.container.appendChild(this.renderer.domElement);

    // Lighting
    this.hemiLight = new THREE.HemisphereLight('#e0f2fe', '#475569', 0.95);
    this.scene.add(this.hemiLight);
    this.sunLight = new THREE.DirectionalLight('#fff8eb', 1.45);
    this.sunLight.position.set(1600, 2600, 1200);
    this.scene.add(this.sunLight);
    this.fillLight = new THREE.DirectionalLight('#93c5fd', 0.42);
    this.fillLight.position.set(-1400, 900, -1200);
    this.scene.add(this.fillLight);

    this.skyRig = createSkyRig(5600);
    this.scene.add(this.skyRig.group);

    this.facades = buildFacadeLibrary(false);
    this.detailGroup = new THREE.Group();
    this.scene.add(this.detailGroup);

    this._buildTerrainBackdrop();
    this._buildSkylineBackdrop();
    this.heroLandmarks = buildHeroLandmarks(this.data.buildings.buildings, { dusk: this.duskMode });
    this.scene.add(this.heroLandmarks.group);
    this._buildWaterPlane();
    this._buildFlowParticles();
    this.transitSim = new TransitSimulator(this.data.transit, { scale: 1.0, dusk: this.duskMode, isStreetWalk: true });
    this.transitSim.setXRay(this.sewerCutaway);
    this.scene.add(this.transitSim.root);
    this._bindControls();

    // Place walker at Washington & 2nd St
    this.teleportTo(this.posX, this.posY, this.yaw);
    this.setSkyTime(this.skyDate, this.skyHour);
    window.addEventListener('resize', () => this.resize());
  }

  sampleGroundZ(x, y) {
    const t = this.data.terrain;
    const col = Math.round((x - t.min_x) / t.cell_ft);
    const row = Math.round((t.max_y - y) / t.cell_ft);
    if (row >= 0 && row < t.rows && col >= 0 && col < t.cols) {
      return (t.z_tenths_ft[row * t.cols + col] || 0) * 0.1;
    }
    return 10.0;
  }

  _buildTerrainBackdrop() {
    const t = this.data.terrain;
    const geo = new THREE.PlaneGeometry(t.max_x - t.min_x, t.max_y - t.min_y, t.cols - 1, t.rows - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, (t.z_tenths_ft[i] || 0) * 0.1 - 1.6);
    geo.computeVertexNormals();

    const tex = new THREE.TextureLoader().load('../data/aerial-2025.jpg', () => this.requestRender(2));
    tex.colorSpace = THREE.SRGBColorSpace;
    this.terrainMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.95,
      transparent: true,
      opacity: 1.0,
    });
    this.terrainMesh = new THREE.Mesh(geo, this.terrainMat);
    this.terrainMesh.position.set((t.min_x + t.max_x) * 0.5, 0, -(t.min_y + t.max_y) * 0.5);
    this.scene.add(this.terrainMesh);
  }

  _buildSkylineBackdrop() {
    // Ultra-fast single-draw-call distant skyline of all 4,343 Hoboken buildings (so horizon always looks real!)
    const buildings = this.data.buildings.buildings;
    const positions = [];
    const normals = [];
    for (const b of buildings) {
      if (!b.r || b.r.length < 6 || isHeroLandmark(b)) continue;
      const n = b.r.length >> 1;
      const baseY = b.gz - 3;
      const topY = b.gz + b.h;
      const ccw = signedArea2D(b.r) >= 0;
      for (let i = 0; i < n; i++) {
        const i0 = ccw ? i : n - 1 - i;
        const i1 = ccw ? (i + 1) % n : (n - 2 - i + n) % n;
        const x0 = b.r[i0 * 2], y0 = b.r[i0 * 2 + 1];
        const x1 = b.r[i1 * 2], y1 = b.r[i1 * 2 + 1];
        const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
        const nx = dy / len, nz = dx / len;
        positions.push(
          x0, baseY, -y0, x1, baseY, -y1, x1, topY, -y1,
          x0, baseY, -y0, x1, topY, -y1, x0, topY, -y0
        );
        for (let k = 0; k < 6; k++) normals.push(nx, 0, nz);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    this.skylineMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.9,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.skylineMesh = new THREE.Mesh(geo, this.skylineMat);
    this.scene.add(this.skylineMesh);
  }

  _buildWaterPlane() {
    const t = this.data.terrain;
    const geo = new THREE.PlaneGeometry((t.max_x - t.min_x) * 1.15, (t.max_y - t.min_y) * 1.15, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.MeshStandardMaterial({
      color: '#0284c7',
      emissive: '#075985',
      emissiveIntensity: 0.3,
      roughness: 0.55,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.waterMesh = new THREE.Mesh(geo, this.waterMat);
    this.waterMesh.position.set((t.min_x + t.max_x) * 0.5, 0.3, -(t.min_y + t.max_y) * 0.5);
    this.scene.add(this.waterMesh);
  }

  _buildFlowParticles() {
    // Animated glowing water flow beads along nearby NHSA sewers in Sewer Cutaway mode!
    this.flowGroup = new THREE.Group();
    this.flowParticles = [];
    this.scene.add(this.flowGroup);
  }

  _rebuildNeighborhood(cx, cy) {
    // Dispose old detailed meshes cleanly
    this.detailGroup.traverse((obj) => {
      if (obj.geometry && !obj.userData?.sharedGeo) obj.geometry.dispose();
      if (obj.material && obj.userData?.ownMat) {
        if (obj.material.map) obj.material.map.dispose();
        obj.material.dispose();
      }
    });
    this.detailGroup.clear();
    this.flowGroup.clear();
    this.flowParticles = [];
    this.pickables = [];
    this.lastStreamCenter = { x: cx, y: cy };

    const R = this.detailRadius;
    const R2 = R * R;

    // 1. Detailed Hoboken Streets (sloped true curb-to-curb asphalt + raised sidewalks + bike lanes)
    this.roadMeshes = [];
    this.bikeMat = new THREE.MeshBasicMaterial({ color: '#16a34a', transparent: true, opacity: 0.72, depthWrite: false });
    const crosswalkMat = new THREE.MeshBasicMaterial({ color: '#f1f5f9', transparent: true, opacity: 0.82, depthWrite: false });
    const nearStreetSegs = [];

    // Helper: create a sloped quad along 3D endpoints a -> b with width w and lateral offset latOff
    const makeSlopedRibbon = (a, b, width, yOff, latOff = 0, uvRepeatLen = 48) => {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 2) return null;
      // Right-hand perpendicular in data (x, y): (dy/len, -dx/len)
      const px = dy / len, py = -dx / len;
      const hw = width * 0.5;
      const alx = a[0] + px * (latOff - hw), aly = a[1] + py * (latOff - hw);
      const arx = a[0] + px * (latOff + hw), ary = a[1] + py * (latOff + hw);
      const blx = b[0] + px * (latOff - hw), bly = b[1] + py * (latOff - hw);
      const brx = b[0] + px * (latOff + hw), bry = b[1] + py * (latOff + hw);
      const za = a[2] + yOff, zb = b[2] + yOff;
      const pos = new Float32Array([
        alx, za, -aly, arx, za, -ary, brx, zb, -bry,
        alx, za, -aly, brx, zb, -bry, blx, zb, -bly,
      ]);
      const norm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
      const vRep = len / uvRepeatLen;
      const uv = new Float32Array([0, 0, 1, 0, 1, vRep, 0, 0, 1, vRep, 0, vRep]);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      return g;
    };

    for (const st of this.data.streets.streets || []) {
      const p0 = st.pts[0];
      if ((p0[0] - cx) ** 2 + (p0[1] - cy) ** 2 > (R + 280) ** 2) continue;
      const curbW = Math.max(20, Math.min(64, st.curb_w || 32));
      const rowW = Math.max(curbW + 18, Math.min(104, st.row_w || 60));

      for (let i = 0; i < st.pts.length - 1; i++) {
        const a = st.pts[i], b = st.pts[i + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len < 4) continue;
        nearStreetSegs.push([a[0], a[1], b[0], b[1]]);

        // Raised concrete sidewalks flanking the road (full ROW apron)
        const swGeo = makeSlopedRibbon(a, b, rowW, 0.22, 0, 24);
        if (swGeo) {
          const swMesh = new THREE.Mesh(swGeo, this.facades.sidewalk);
          this.detailGroup.add(swMesh);
        }

        // Sloped asphalt roadway (turns glassy translucent in Sewer Cutaway mode!)
        const rdGeo = makeSlopedRibbon(a, b, curbW, 0.42, 0, 48);
        if (rdGeo) {
          const rdMesh = new THREE.Mesh(rdGeo, this.facades.asphalt);
          this.detailGroup.add(rdMesh);
          this.roadMeshes.push(rdMesh);
        }

        // Crosswalk zebra stripes near street intersections
        if (len > 48) {
          const angle = Math.atan2(dy, dx);
          for (const endFrac of [0.06, 0.94]) {
            const cwx = a[0] + dx * endFrac;
            const cwy = a[1] + dy * endFrac;
            const cwz = a[2] * (1 - endFrac) + b[2] * endFrac;
            const cwGeo = new THREE.PlaneGeometry(7.5, curbW * 0.84);
            cwGeo.rotateX(-Math.PI / 2);
            const cw = new THREE.Mesh(cwGeo, crosswalkMat);
            cw.position.set(cwx, cwz + 0.50, -cwy);
            cw.rotation.y = angle;
            this.detailGroup.add(cw);
          }
        }
      }
    }

    // Green bike lane ribbons offset cleanly to right-hand curb lane (never blocking center sewer trench!)
    for (const bl of [...(this.data.streets.bike_lanes || []), ...(this.data.streets.protected_bike || [])]) {
      const p0 = bl.pts[0];
      if ((p0[0] - cx) ** 2 + (p0[1] - cy) ** 2 > (R + 200) ** 2) continue;
      for (let i = 0; i < bl.pts.length - 1; i++) {
        const g = makeSlopedRibbon(bl.pts[i], bl.pts[i + 1], 4.2, 0.48, 11.0, 24);
        if (g) this.detailGroup.add(new THREE.Mesh(g, this.bikeMat));
      }
    }

    // Helper: distance & direction from a point (px, py) to nearest street segment
    const nearestStreetPoint = (px, py) => {
      let bestD2 = Infinity;
      let bestX = px, bestY = py;
      for (let k = 0; k < nearStreetSegs.length; k++) {
        const [ax, ay, bx, by] = nearStreetSegs[k];
        const vx = bx - ax, vy = by - ay;
        const l2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l2));
        const qx = ax + vx * t, qy = ay + vy * t;
        const d2 = (px - qx) ** 2 + (py - qy) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestX = qx; bestY = qy; }
      }
      return { dist: Math.sqrt(bestD2), sx: bestX, sy: bestY };
    };

    // 2. Detailed Hoboken Buildings (textured brick/brownstone/glass walls + cornices + stoops + storefronts!)
    const buildings = this.data.buildings.buildings;
    const corniceMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.75 });
    const stoopMat = new THREE.MeshStandardMaterial({ color: '#7c6a5e', roughness: 0.9 });
    const doorMat = new THREE.MeshStandardMaterial({ color: '#1e1b18', roughness: 0.6 });
    const shopGlassMat = new THREE.MeshStandardMaterial({
      color: this.duskMode ? '#fef08a' : '#38bdf8',
      emissive: this.duskMode ? '#f59e0b' : '#0284c7',
      emissiveIntensity: this.duskMode ? 0.65 : 0.12,
      roughness: 0.15,
      metalness: 0.35,
    });

    for (let bIdx = 0; bIdx < buildings.length; bIdx++) {
      const b = buildings[bIdx];
      if ((b.cx - cx) ** 2 + (b.cy - cy) ** 2 > R2) continue;
      if (!b.r || b.r.length < 6 || isHeroLandmark(b)) continue;

      const matKey = pickFacadeKey(b, bIdx);
      const wallMat = this.facades[matKey];
      const nPts = b.r.length >> 1;
      const ccw = signedArea2D(b.r) >= 0;
      const pts = [];
      for (let i = 0; i < nPts; i++) {
        const k = ccw ? i : nPts - 1 - i;
        pts.push(new THREE.Vector2(b.r[k * 2], b.r[k * 2 + 1]));
      }

      // Build UV-mapped walls scaled to real feet (1 texture repeat = 48 ft wide × 44 ft tall = ~4 stories!)
      const wPos = [], wNorm = [], wUv = [];
      const baseY = b.gz - 2.0;
      const topY = b.gz + b.h;
      const vRep = Math.max(0.5, b.h / 44.0);

      let frontEdge = null;
      let bestFrontScore = Infinity;

      for (let i = 0; i < pts.length; i++) {
        const p0 = pts[i];
        const p1 = pts[(i + 1) % pts.length];
        const dx = p1.x - p0.x, dy = p1.y - p0.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.5) continue;
        // Outward normal in data (x, y) for CCW ring: (dy/len, -dx/len) -> in Three.js (X, Z=-y): (nx, nz) = (dy/len, dx/len)
        const dnx = dy / len, dny = -dx / len;
        const nx = dnx, nz = -dny;
        const uRep = len / 48.0;

        // Slightly inset outward by +0.18 ft so detailed facade cleanly covers skyline backdrop without z-fighting
        const ox = nx * 0.18, oz = nz * 0.18;
        const x0 = p0.x + ox, z0 = -p0.y + oz;
        const x1 = p1.x + ox, z1 = -p1.y + oz;

        wPos.push(
          x0, baseY, z0, x1, baseY, z1, x1, topY, z1,
          x0, baseY, z0, x1, topY, z1, x0, topY, z0
        );
        for (let k = 0; k < 6; k++) wNorm.push(nx, 0, nz);
        wUv.push(0, 0, uRep, 0, uRep, vRep, 0, 0, uRep, vRep, 0, vRep);

        // Score edges as true STREET-FACING FRONTAGE (faces nearest street & within ~75 ft of centerline!)
        if (len >= 12 && len <= 130) {
          const emx = (p0.x + p1.x) * 0.5;
          const emy = (p0.y + p1.y) * 0.5;
          const ns = nearestStreetPoint(emx, emy);
          const toStX = ns.sx - emx, toStY = ns.sy - emy;
          const toStL = Math.hypot(toStX, toStY) || 1;
          const facingDot = (dnx * toStX + dny * toStY) / toStL;
          if (facingDot > 0.45 && ns.dist < 85) {
            const score = ns.dist - facingDot * 18;
            if (score < bestFrontScore) {
              bestFrontScore = score;
              frontEdge = { p0, p1, nx, nz, len, angle: Math.atan2(dy, dx) };
            }
          }
        }
      }

      if (wPos.length) {
        const wGeo = new THREE.BufferGeometry();
        wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
        wGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));
        wGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
        const mesh = new THREE.Mesh(wGeo, wallMat);
        mesh.userData = { kind: 'building', building: b, bIdx };
        this.detailGroup.add(mesh);
        this.pickables.push(mesh);
      }

      // Roof cornice band on street-facing frontage of historic / low-to-mid-rise buildings
      if (frontEdge && b.h >= 22 && b.h <= 75) {
        const e = frontEdge;
        const mx = (e.p0.x + e.p1.x) * 0.5 + e.nx * 0.9;
        const mz = -(e.p0.y + e.p1.y) * 0.5 + e.nz * 0.9;
        const cGeo = new THREE.BoxGeometry(e.len + 1.4, 2.2, 2.2);
        const cMesh = new THREE.Mesh(cGeo, corniceMat);
        cMesh.position.set(mx, topY - 0.8, mz);
        cMesh.rotation.y = e.angle;
        this.detailGroup.add(cMesh);
      }

      // Ground-floor Storefront (glass bays + colored awning + REAL OSM shop name fascia!) OR Brownstone Stoop!
      if (frontEdge && b.h >= 16) {
        const e = frontEdge;
        const isCommercial = b.cls === '4A' || b.cls === '4A/2' || (b.shops && b.shops.length > 0);
        const mx = (e.p0.x + e.p1.x) * 0.5;
        const mz = -(e.p0.y + e.p1.y) * 0.5;

        if (isCommercial) {
          const shopW = Math.min(e.len * 0.88, 56);
          // Ground-floor storefront display window
          const gGeo = new THREE.BoxGeometry(shopW, 9.5, 0.9);
          const gMesh = new THREE.Mesh(gGeo, shopGlassMat);
          gMesh.position.set(mx + e.nx * 0.5, b.gz + 5.6, mz + e.nz * 0.5);
          gMesh.rotation.y = e.angle;
          this.detailGroup.add(gMesh);

          // Colored sloped storefront awning
          const awnCol = AWNING_COLORS[bIdx % AWNING_COLORS.length];
          const awnMat = new THREE.MeshStandardMaterial({ color: awnCol, roughness: 0.85 });
          const awnGeo = new THREE.BoxGeometry(shopW + 1.2, 1.4, 5.2);
          const awn = new THREE.Mesh(awnGeo, awnMat);
          awn.position.set(mx + e.nx * 2.7, b.gz + 10.8, mz + e.nz * 2.7);
          awn.rotation.y = e.angle;
          this.detailGroup.add(awn);

          // Real OSM Storefront Signboard (or address/building title on commercial Washington St storefronts!)
          const signTitle = (b.shops && b.shops.length > 0) ? b.shops[0] : (b.name || '');
          if (signTitle && (b.cx - cx) ** 2 + (b.cy - cy) ** 2 < 520 * 520) {
            const signTex = createStorefrontSignTexture(signTitle, awnCol, '#fefce8');
            const signMat = new THREE.MeshBasicMaterial({ map: signTex });
            const signGeo = new THREE.PlaneGeometry(Math.min(shopW, 24), 3.4);
            const sign = new THREE.Mesh(signGeo, signMat);
            sign.position.set(mx + e.nx * 1.2, b.gz + 13.0, mz + e.nz * 1.2);
            sign.rotation.y = Math.atan2(e.nx, e.nz);
            sign.userData = { ownMat: true };
            this.detailGroup.add(sign);
          }
        } else if (b.h <= 62 && (b.cls === '2' || b.cls === '4C')) {
          // Classic Hoboken brownstone stoop & recessed front door!
          const stGeo = new THREE.BoxGeometry(Math.min(7.2, e.len * 0.42), 3.8, 5.4);
          const stMesh = new THREE.Mesh(stGeo, stoopMat);
          stMesh.position.set(mx + e.nx * 2.7, b.gz + 1.9, mz + e.nz * 2.7);
          stMesh.rotation.y = e.angle;
          this.detailGroup.add(stMesh);

          const drGeo = new THREE.BoxGeometry(4.2, 8.2, 0.7);
          const drMesh = new THREE.Mesh(drGeo, doorMat);
          drMesh.position.set(mx + e.nx * 0.45, b.gz + 6.8, mz + e.nz * 0.45);
          drMesh.rotation.y = e.angle;
          this.detailGroup.add(drMesh);
        }
      }
    }

    // 3. Detailed Street Trees & Tree Pits within radius (instanced!)
    const nearTrees = (this.data.trees.trees || []).filter((t) => (t[0] - cx) ** 2 + (t[1] - cy) ** 2 <= R2);
    if (nearTrees.length) {
      const trunkGeo = new THREE.CylinderGeometry(0.6, 1.0, 1.0, 6);
      trunkGeo.translate(0, 0.5, 0);
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#5c4033', roughness: 0.95 });
      const crownGeo = new THREE.IcosahedronGeometry(0.5, 1);
      const crownMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
      const pitGeo = new THREE.BoxGeometry(5.5, 0.3, 5.5);
      const pitMat = new THREE.MeshStandardMaterial({ color: '#3b2f26', roughness: 1.0 });

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, nearTrees.length);
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, nearTrees.length);
      const pits = new THREE.InstancedMesh(pitGeo, pitMat, nearTrees.length);
      const dummy = new THREE.Object3D();
      const col = new THREE.Color();

      nearTrees.forEach((t, i) => {
        const [tx, ty, gz, h, cw, sp] = t;
        const trunkH = Math.max(6.5, h * 0.36);
        dummy.position.set(tx, gz + 0.35, -ty);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pits.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tx, gz + 0.2, -ty);
        dummy.scale.set(1, trunkH, 1);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        const cH = Math.max(9, h * 0.66);
        const cR = Math.max(8, cw);
        dummy.position.set(tx, gz + trunkH + cH * 0.38, -ty);
        dummy.scale.set(cR, cH, cR);
        dummy.updateMatrix();
        crowns.setMatrixAt(i, dummy.matrix);

        const hash = ((i * 2654435761) >>> 0) % 100 / 100;
        col.setHSL(/pine|spruce|cedar/i.test(sp || '') ? 0.38 : 0.28 + hash * 0.08, 0.45, 0.30 + hash * 0.14);
        crowns.setColorAt(i, col);
      });
      pits.instanceMatrix.needsUpdate = true;
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      crowns.instanceColor.needsUpdate = true;
      this.detailGroup.add(pits, trunks, crowns);
    }

    // 4. Streetlights & Citi Bike Docks nearby
    const nearLights = (this.data.lights.lights || []).filter((l) => (l[0] - cx) ** 2 + (l[1] - cy) ** 2 <= R2);
    if (nearLights.length) {
      const pGeo = new THREE.CylinderGeometry(0.32, 0.5, 16, 6);
      pGeo.translate(0, 8, 0);
      const pMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.7 });
      const bGeo = new THREE.SphereGeometry(1.15, 8, 8);
      const bMat = new THREE.MeshBasicMaterial({ color: this.duskMode ? '#fde047' : '#e2e8f0' });
      const poles = new THREE.InstancedMesh(pGeo, pMat, nearLights.length);
      const bulbs = new THREE.InstancedMesh(bGeo, bMat, nearLights.length);
      const dummy = new THREE.Object3D();
      nearLights.forEach((l, i) => {
        dummy.position.set(l[0], l[2] + 0.3, -l[1]);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
        dummy.position.set(l[0], l[2] + 16.8, -l[1]);
        dummy.updateMatrix();
        bulbs.setMatrixAt(i, dummy.matrix);
      });
      poles.instanceMatrix.needsUpdate = true;
      bulbs.instanceMatrix.needsUpdate = true;
      this.detailGroup.add(poles, bulbs);
    }

    // Citi Bike Stations (distinctive cobalt blue bike racks!)
    const dockMat = new THREE.MeshStandardMaterial({ color: '#2563eb', roughness: 0.4, metalness: 0.3 });
    for (const cb of this.data.transit.citibike || []) {
      if ((cb.x - cx) ** 2 + (cb.y - cy) ** 2 > R2) continue;
      const g = new THREE.BoxGeometry(18, 3.2, 4.5);
      const m = new THREE.Mesh(g, dockMat);
      m.position.set(cb.x, cb.z + 1.8, -cb.y);
      m.userData = { kind: 'station', station: cb, stationKind: 'CITI BIKE DOCK' };
      this.detailGroup.add(m);
      this.pickables.push(m);
    }

    // 5. Subsurface NHSA Sewer Cutaway Pipes (TRUE 3D cylindrical conduits at invert depth!) + Catch Basin Vertical Shafts!
    this.sewerCutawayGroup = new THREE.Group();
    const beadGeo = new THREE.SphereGeometry(1.1, 6, 6);
    const beadMat = new THREE.MeshBasicMaterial({ color: '#67e8f9' });

    for (const s of this.data.subsurface.sewers || []) {
      const p0 = s.pts[0];
      if ((p0[0] - cx) ** 2 + (p0[1] - cy) ** 2 > (R + 120) ** 2) continue;
      const diamFt = Math.max(1.8, Math.min(6.5, (s.diam_in || 18) / 12.0));
      const isBrick = s.mat === 'BR' || /1916/i.test(s.era || '');
      const color = diamFt >= 3.0 ? '#f97316' : (isBrick ? '#fbbf24' : '#14b8a6');
      const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.75, roughness: 0.3 });

      const curvePts = s.pts.map((p) => new THREE.Vector3(p[0], p[2], -p[1]));
      if (curvePts.length < 2) continue;
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const tGeo = new THREE.TubeGeometry(curve, Math.max(4, curvePts.length * 3), diamFt * 0.55, 8, false);
      const pipeMesh = new THREE.Mesh(tGeo, mat);
      pipeMesh.renderOrder = 8;
      pipeMesh.userData = { kind: 'sewer', sewer: s };
      this.sewerCutawayGroup.add(pipeMesh);
      this.pickables.push(pipeMesh);

      // Add a glowing flow bead traveling along nearby sewer segments
      if (this.flowParticles.length < 90 && (p0[0] - cx) ** 2 + (p0[1] - cy) ** 2 < 450 * 450) {
        const bead = new THREE.Mesh(beadGeo, beadMat);
        bead.userData = { sharedGeo: true };
        this.flowGroup.add(bead);
        this.flowParticles.push({ mesh: bead, a: curvePts[0], b: curvePts[curvePts.length - 1], t: Math.random() });
      }
    }

    // Vertical catch basin shafts connecting street grates down to sewer level
    const shaftMat = new THREE.MeshStandardMaterial({ color: '#06b6d4', emissive: '#0891b2', emissiveIntensity: 0.5 });
    for (const inl of this.data.subsurface.inlets || []) {
      if ((inl.x - cx) ** 2 + (inl.y - cy) ** 2 > R2) continue;
      const sGeo = new THREE.CylinderGeometry(1.4, 1.4, 9.5, 8);
      const m = new THREE.Mesh(sGeo, shaftMat);
      m.position.set(inl.x, inl.gz - 4.4, -inl.y);
      this.sewerCutawayGroup.add(m);
    }

    // Underground PATH Tunnel Tubes nearby (visible in Cutaway near Hoboken Terminal / Observer Hwy!)
    const pathMat = new THREE.MeshStandardMaterial({ color: '#2563eb', emissive: '#3b82f6', emissiveIntensity: 0.7, roughness: 0.35 });
    for (const pl of this.data.transit.path_lines || []) {
      const p0 = pl.pts[0];
      if ((p0[0] - cx) ** 2 + (p0[1] - cy) ** 2 > (R + 400) ** 2) continue;
      const pts3 = pl.pts.map((p) => new THREE.Vector3(p[0], p[2], -p[1]));
      if (pts3.length < 2) continue;
      const tGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts3), 24, 8.5, 10, false);
      this.sewerCutawayGroup.add(new THREE.Mesh(tGeo, pathMat));
    }

    this.sewerCutawayGroup.visible = this.sewerCutaway;
    this.flowGroup.visible = this.sewerCutaway;
    this.detailGroup.add(this.sewerCutawayGroup);

    // Apply current cutaway pavement opacity
    this._applyCutawayVisuals();
  }

  _applyCutawayVisuals() {
    this.terrainMesh.visible = !this.sewerCutaway;
    this.waterMesh.visible = !this.sewerCutaway || this.surgeFt > 0;
    this.facades.asphalt.opacity = this.sewerCutaway ? 0.16 : 1.0;
    this.facades.asphalt.depthWrite = !this.sewerCutaway;
    this.facades.sidewalk.transparent = this.sewerCutaway;
    this.facades.sidewalk.opacity = this.sewerCutaway ? 0.35 : 1.0;
    this.facades.sidewalk.depthWrite = !this.sewerCutaway;
    if (this.bikeMat) this.bikeMat.opacity = this.sewerCutaway ? 0.14 : 0.72;
    if (this.sewerCutawayGroup) this.sewerCutawayGroup.visible = this.sewerCutaway;
    if (this.flowGroup) this.flowGroup.visible = this.sewerCutaway;
    if (this.transitSim) this.transitSim.setXRay(this.sewerCutaway);
  }

  setLiveTransit(enabled) {
    if (!this.transitSim) return;
    this.transitSim.setEnabled(enabled);
    this.requestRender(3);
  }

  setSewerCutaway(enabled) {
    this.sewerCutaway = enabled;
    if (!this.initialized) return;
    this._applyCutawayVisuals();
    this.requestRender(4);
  }

  setElevatedView(elevated) {
    this.eyeHeight = elevated ? 28.0 : 5.8;
    this._syncCamera();
    this.requestRender(2);
  }

  setStormSurge(ft) {
    this.surgeFt = ft;
    if (!this.initialized) return;
    this.waterMesh.position.y = Math.max(0.3, ft);
    this.waterMat.opacity = ft > 0 ? 0.62 : 0.45;
    this.requestRender(2);
  }

  setSkyTime(dateStr, hourLocal) {
    this.skyDate = dateStr;
    this.skyHour = hourLocal;
    const sky = computeHobokenSky(dateStr, hourLocal);
    this.currentSky = sky;
    if (!this.initialized) return sky;

    const wantDusk = sky.sunAltDeg < 5;
    if (wantDusk !== this.duskMode) {
      this.duskMode = wantDusk;
      this.facades = buildFacadeLibrary(wantDusk);
      this.heroLandmarks?.setDusk(wantDusk);
      this._rebuildNeighborhood(this.posX, this.posY);
    }
    this.scene.background.set(sky.skyHex);
    this.scene.fog.color.set(sky.skyHex);
    this.hemiLight.color.set(sky.hemiSky);
    this.hemiLight.groundColor.set(sky.hemiGround);
    this.hemiLight.intensity = sky.hemiIntensity;
    this.sunLight.color.set(sky.sunColor);
    this.sunLight.intensity = sky.sunIntensity;
    const ld = sky.sunAltDeg > 2 ? sky.sunDir : sky.moonDir;
    this.sunLight.position.set(this.posX + ld.x * 2600, Math.max(250, ld.y * 2600), -this.posY + ld.z * 2600);
    if (this.skyRig) this.skyRig.update(sky, this.posX, -this.posY);
    this.requestRender(3);
    return sky;
  }

  walkToTree(t) {
    // Stand 32 ft back on the street/sidewalk facing the tree!
    this.teleportTo(t.x - 28, t.y - 22, Math.atan2(28, 22));
  }

  captureFrameDataURL() {
    if (!this.initialized) return null;
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  setDusk(enabled) {
    this.duskMode = enabled;
    if (!this.initialized) return;
    const bg = enabled ? '#0f172a' : '#b8daf8';
    this.scene.background.set(bg);
    this.scene.fog.color.set(bg);
    this.hemiLight.intensity = enabled ? 0.48 : 0.95;
    this.sunLight.intensity = enabled ? 0.55 : 1.45;
    this.sunLight.color.set(enabled ? '#fb923c' : '#fff8eb');
    this.facades = buildFacadeLibrary(enabled);
    this.heroLandmarks?.setDusk(enabled);
    this._rebuildNeighborhood(this.posX, this.posY);
    this.requestRender(3);
  }

  teleportTo(x, y, yaw = 0) {
    this.posX = Math.max(-3400, Math.min(3400, x));
    this.posY = Math.max(-4600, Math.min(5200, y));
    this.yaw = yaw;
    this.pitch = 0.04;
    if (this.initialized) {
      this._rebuildNeighborhood(this.posX, this.posY);
      this._syncCamera();
      this.requestRender(3);
    }
  }

  walkToBuilding(b) {
    // Snap walker to nearest street centerline vertex so you stand on the street facing the building!
    let best = null;
    let bestD = Infinity;
    for (const st of this.data.streets.streets || []) {
      for (const pt of st.pts) {
        const d = (pt[0] - b.cx) ** 2 + (pt[1] - b.cy) ** 2;
        if (d > 400 && d < bestD) { bestD = d; best = pt; }
      }
    }
    const sx = best ? best[0] : b.cx - 45;
    const sy = best ? best[1] : b.cy - 45;
    const yaw = Math.atan2(b.cx - sx, b.cy - sy);
    this.teleportTo(sx, sy, yaw);
  }

  _syncCamera() {
    const gz = this.sampleGroundZ(this.posX, this.posY);
    const camY = gz + this.eyeHeight;
    this.camera.position.set(this.posX, camY, -this.posY);

    // Look vector from yaw (0 = North -Z, positive = East +X) and pitch
    const cp = Math.cos(this.pitch);
    const lx = Math.sin(this.yaw) * cp;
    const ly = Math.sin(this.pitch);
    const lz = -Math.cos(this.yaw) * cp;
    this.camera.lookAt(this.posX + lx * 100, camY + ly * 100, -this.posY + lz * 100);

    // Update live HUD elevation & street status
    this.callbacks.onWalkTelemetry?.({
      x: this.posX,
      y: this.posY,
      gz: +gz.toFixed(1),
      camY: +camY.toFixed(1),
      yawDeg: Math.round(((this.yaw * 180) / Math.PI + 360) % 360),
    });
  }

  _bindControls() {
    const dom = this.renderer.domElement;
    this.raycaster = new THREE.Raycaster();

    // Keyboard WASD + Arrows
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      this.keys.add(e.code);
      this.requestRender(4);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));

    // Unified Pointer Look + Tap-to-Inspect (mouse drag on desktop, 1-finger drag on mobile!)
    let drag = null;
    dom.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: 0 };
      dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      drag.moved += Math.hypot(dx, dy);

      const sens = e.pointerType === 'touch' ? 0.0052 : 0.004;
      this.yaw -= dx * sens;
      this.pitch = Math.max(-1.05, Math.min(1.15, this.pitch - dy * sens));
      this._syncCamera();
      this.requestRender(2);
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const wasTap = drag.moved < 8;
      const cx = e.clientX, cy = e.clientY;
      drag = null;
      if (wasTap) this._pickAt(cx, cy);
    };
    dom.addEventListener('pointerup', endDrag);
    dom.addEventListener('pointercancel', () => { drag = null; });

    // Mobile Virtual Thumb Joystick
    const pad = document.getElementById('walk-joystick');
    const knob = document.getElementById('walk-joystick-knob');
    if (pad && knob) {
      let jId = null;
      const maxR = 34;
      const updateJoy = (clientX, clientY) => {
        const r = pad.getBoundingClientRect();
        let dx = clientX - (r.left + r.width * 0.5);
        let dy = clientY - (r.top + r.height * 0.5);
        const len = Math.hypot(dx, dy);
        if (len > maxR) { dx = (dx / len) * maxR; dy = (dy / len) * maxR; }
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
        this.joyVec.x = dx / maxR;
        this.joyVec.y = -dy / maxR; // Up = forward (+1)
        this.requestRender(4);
      };
      pad.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        jId = e.pointerId;
        pad.setPointerCapture(e.pointerId);
        updateJoy(e.clientX, e.clientY);
      });
      pad.addEventListener('pointermove', (e) => {
        if (e.pointerId !== jId) return;
        e.stopPropagation();
        updateJoy(e.clientX, e.clientY);
      });
      const resetJoy = (e) => {
        if (e.pointerId !== jId) return;
        jId = null;
        knob.style.transform = 'translate(0px, 0px)';
        this.joyVec.x = 0;
        this.joyVec.y = 0;
      };
      pad.addEventListener('pointerup', resetJoy);
      pad.addEventListener('pointercancel', resetJoy);
    }
  }

  _pickAt(clientX, clientY) {
    const dom = this.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    if (this.transitSim) {
      const vHits = this.raycaster.intersectObjects(this.transitSim.getPickables(), false);
      if (vHits.length) {
        this.callbacks.onSelectVehicle?.(vHits[0].object.userData.vehicle);
        return;
      }
    }
    const vis = [
      ...this.pickables.filter((o) => o.visible && o.parent?.visible !== false),
      ...(this.heroLandmarks?.pickables || []),
    ];
    const hits = this.raycaster.intersectObjects(vis, false);
    if (!hits.length) return;
    const ud = hits[0].object.userData;
    if (ud.kind === 'sewer' && this.sewerCutaway) this.callbacks.onSelectSewer?.(ud.sewer);
    else if (ud.kind === 'station') this.callbacks.onSelectStation?.(ud.station, ud.stationKind);
    else if (ud.kind === 'building') this.callbacks.onSelectBuilding?.(ud.building, ud.bIdx);
  }

  requestRender(frames = 2) {
    this.settleFrames = Math.max(this.settleFrames || 0, frames);
    if (this.active && this.rafId === null) {
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(() => this._loop());
    }
  }

  setActive(active) {
    this.active = active;
    if (active) {
      this.init();
      this.requestRender(4);
    } else if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resize() {
    if (!this.initialized || !this.container.clientWidth || !this.container.clientHeight) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.requestRender(2);
  }

  _loop() {
    this.rafId = null;
    if (!this.active) return;

    const now = performance.now();
    const dt = Math.min(0.08, (now - this.lastTime) / 1000);
    this.lastTime = now;

    // Combine WASD/Arrow keys + mobile virtual joystick
    let fwd = this.joyVec.y;
    let strafe = this.joyVec.x;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fwd += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fwd -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) strafe += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) strafe -= 1;

    const moving = Math.abs(fwd) > 0.02 || Math.abs(strafe) > 0.02;
    if (moving) {
      const speed = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) ? 130 : 52;
      const sinY = Math.sin(this.yaw);
      const cosY = Math.cos(this.yaw);
      this.posX = Math.max(-3400, Math.min(3400, this.posX + (sinY * fwd + cosY * strafe) * speed * dt));
      this.posY = Math.max(-4600, Math.min(5200, this.posY + (cosY * fwd - sinY * strafe) * speed * dt));

      if (Math.hypot(this.posX - this.lastStreamCenter.x, this.posY - this.lastStreamCenter.y) > 280) {
        this._rebuildNeighborhood(this.posX, this.posY);
      }
      this._syncCamera();
    }

    // Animate subterranean sewer flow beads & living Hoboken transit vehicles
    const animatingFlow = this.sewerCutaway && this.flowParticles.length > 0;
    if (animatingFlow) {
      for (const fp of this.flowParticles) {
        fp.t = (fp.t + dt * 0.28) % 1;
        fp.mesh.position.lerpVectors(fp.a, fp.b, fp.t);
      }
    }
    const animatingTransit = Boolean(this.transitSim && this.transitSim.isAnimating());
    if (animatingTransit) {
      this.transitSim.update(dt, this.surgeFt);
    }

    this.renderer.render(this.scene, this.camera);

    if (this.settleFrames > 0) this.settleFrames--;
    if (moving || animatingFlow || animatingTransit || this.settleFrames > 0) {
      this.rafId = requestAnimationFrame(() => this._loop());
    }
  }
}
